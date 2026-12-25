const { guardOutputPipes } = require('./lib/outputPipes');
guardOutputPipes(error => log('output stream error', error.stack || error));
const { createPerfLog } = require('./lib/perfLog');
let perf = { enabled: false, mark() {}, ipc() {}, count() {}, flush() {}, snapshot: () => null };
const perfStart = process.hrtime.bigint();
const perfElapsed = () => Number(process.hrtime.bigint() - perfStart) / 1e6;
const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  Menu,
  crashReporter,
  screen,
  net,
  nativeImage,
  Notification,
  session,
  globalShortcut,
  safeStorage
} = require('electron');
const path = require('path');
const fs = require('fs');
const { Worker } = require('worker_threads');

const steam = require('./lib/steam');
const ffmpeg = require('./lib/ffmpeg');
const { capabilities } = require('./lib/capabilities');
const { Settings } = require('./lib/settings');
const { loadCatalog, createTranslator, resolveLanguage, pickSystemLocale } = require('./lib/i18n');
const { Library } = require('./lib/library');
const { writeEditorHandoffBundle } = require('./lib/editorHandoffWriter');
const { runRecording, Cancelled } = require('./lib/recordingRun');
const { createGegenschlagService } = require('./lib/gegenschlagService');
const { createEconomyPopout } = require('./lib/economyPopout');
const { registerEconomyLiveIpc } = require('./lib/economyLiveIpc');
const { resolveRecordingHelperInfo } = require('./lib/recordingHelper');
const { createAssetBridge, normalizeAssetInput } = require('./lib/recordingAssetBridge');
const { resolveHlaeDir, overrideWarning: hlaeOverrideWarning } = require('./lib/recordingAssets');
const { loadManifest, pinsSummary } = require('./lib/recordingAssetPins');
const { buildRecordingJob } = require('./lib/recordingJob');
const presetCatalog = require('./lib/presetCatalog');
const { readCustomPresets, resolvePreset } = require('./lib/recordingPresets');
const { buildReplayPayload } = require('./lib/replayData');
const ClipPreviewMap = require('./lib/clipPreviewMap');
const { demoRef } = require('./lib/demoRef');
const { DATA_VERSION } = require('./lib/demo');
const { resolvePlayerIdentity, normalizeSlot, safeConsoleName } = require('./lib/playerIdentity');
const ClipTiming = require('./lib/clipTiming');
const { buildParserHealthState } = require('./lib/parseHealth');
const { parserBuild } = require('./lib/parserAdapter');
const { DemoStore } = require('./lib/store');
const { buildMatchStats } = require('./lib/stats');
const { buildWeapons } = require('./lib/weapons');
const { heatPoints } = require('./lib/heat');
const { matchSummary, gameMode, PROFILE_VERSION } = require('./lib/profile');
const { unpackTrack } = require('./lib/track');
const { INTEGRITY_VERSION, scoreIntegrity } = require('./lib/integrity');
const { AIM_VERSION, summarizeAim, aimTotals } = require('./lib/aim');
const {
  BASELINE_VERSION,
  REVIEW_FLAGS_VERSION,
  buildBaseline,
  baselineSummary,
  comparePlayerToBaseline,
  playerAimSamples,
  deriveReviewEvents,
  mergeReviewFlags
} = require('./lib/communityBaseline');
const { ROUNDS_VERSION } = require('./lib/rounds');
const { MOVES_VERSION, reactionsOf } = require('./lib/killMoves');
const { SNAPSHOT_VERSION } = require('./lib/highlightSnapshots');
const {
  CANDIDATES_VERSION,
  buildDemoCandidatePool,
  rankForStack,
  toHighlightView,
  matchScore,
  playerStats,
  participantsOf
} = require('./lib/highlightAnalysis');
const { MatchStacks, effectiveStack } = require('./lib/matchStacks');
const { buildRounds, roundPositions } = require('./lib/economy');
const { reviewDeaths, DEATHS_VERSION } = require('./lib/deaths');
const { META_VERSION } = require('./lib/playerMeta');
const { utilityStats } = require('./lib/utilityStats');
const { decodeCrosshair } = require('./lib/crosshair');
const { Hltv } = require('./lib/hltv');
const { Replay3d } = require('./lib/replay3d');
const share = require('./lib/share');
const { ensureGeometry } = require('./lib/geometry');
const { MatchDownloader, fetchGcMatches } = require('./lib/matches');
const { decode } = require('./lib/proto');
const { Community, signIn, signOut, watchCookies, loginCookieSummary, PARTITION } = require('./lib/community');
const hlae = require('./lib/hlae');
const {
  HlaeSession,
  Cs2SessionManager,
  loadMap,
  prepareWatchCommands,
  preparePracticeLoadCommands,
  preparePracticeServerCommands,
  preparePracticeGotoCommands
} = require('./lib/hlaeSession');
const { createCs2Ownership } = require('./lib/cs2Ownership');
const { matchesImage, imageBackup } = require('./lib/lineupImages');
const { UtilityStore, steamScreenshots, shareCode, shortCode, readCodes, sameLineup, REMOTE_IMAGE } = require('./lib/utility');
const { AvatarStore } = require('./lib/avatars');
const { ThemeArt } = require('./lib/themeArt');
const { Updater } = require('./lib/updater');
const { Gallery, quaxUpload, SHORT_URL: GALLERY_SHORT, isPageLink } = require('./lib/gallery');
const { InventoryStore, localCurrency } = require('./lib/inventory');
const { InvestmentStore } = require('./lib/investments');
const { captureSite } = require('./lib/siteCapture');
const { SteamClient } = require('./lib/steamClient');
const { DRILLS, WARMUP, anglePairs, angles, buildReps } = require('./lib/drills');
const { Gsi, runTraining, runRecorder, newToken } = require('./lib/training');
const { scoreOf, SCORE_HOW } = require('./lib/drillStats');
const scenarioCodes = require('./lib/scenarios');
const { Scenarios, pickFloor, jigglePoints, aimPoint } = require('./lib/scenarios');
const { loadGeometry } = require('./lib/geometry');

let win;
let settings;
let env;
const localeCatalog = loadCatalog();
const mainI18n = createTranslator({ catalog: localeCatalog, language: 'en' });
function systemLocale() {
  if (process.env.DEMOLAB_SYSTEM_LOCALE) return process.env.DEMOLAB_SYSTEM_LOCALE;
  // getLocale() depends on the bundled Chromium locale packs (electronLanguages in package.json);
  // preferred system languages also work from Windows' own language list and give the user's
  // ordered preferences rather than the regional format.
  const preferred = app.getPreferredSystemLanguages?.() || [];
  return pickSystemLocale(preferred, app.getLocale());
}
function syncMainLanguage() {
  const language = resolveLanguage(settings?.get().language, systemLocale());
  if (mainI18n.language !== language) mainI18n.setLanguage(language);
  return language;
}
function trMain(text, vars) {
  syncMainLanguage();
  return mainI18n.tr(text, vars);
}
let recorder = null;
let economyLive = null; // lazy Gegenschlag live-economy sidecar service (starts on first Economy open)
let economyPopout = null; // compact always-on-top Economy companion window (singleton)
let watching = null; // the "Watch in CS2" / "Practice in CS2" request being opened
let ffmpegFound = null;
function resolveFfmpegPath() {
  return ffmpeg.resolve(String(process.env.DEMOLAB_FFMPEG_PATH || '').trim(), { userData: app.getPath('userData') });
}
// Single-owner CS2 lifecycle guard and the shared Watch/Practice/training/scenario session manager.
const cs2Ownership = createCs2Ownership();
const sessions = new Cs2SessionManager({
  createSession: () =>
    new HlaeSession({
      dir: hlaeDir(),
      cs2Dir: env.cs2Dir,
      port: s().hlae.port,
      width: s().hlae.width,
      height: s().hlae.height,
      ffmpegPath: ffmpegFound || 'ffmpeg',
      log: m => log('watch:', m),
      onChange: () => syncFinishKey()
    }),
  startupWaitMs: () => s().timing.startupWait * 1000,
  log: m => log('watch:', m),
  onChange: () => syncFinishKey()
});
function isCs2Running() {
  return cs2Ownership.isBusy() || sessions.isActive() || hlae.cs2Pids().length > 0;
}
let assetsBridge = null;
let encoderReady = Promise.resolve();
const sizeProbeCache = new Map();
let downloader;
const community = new Community();
let communityState = 'unknown'; // 'ok' | 'signedOut' | 'unknown' (not checked yet)
let store; // DemoStore: parsed data, failures and custom names, keyed by demo content
let matchStacks; // MatchStacks: per-match selected highlight stacks (local JSON)
let utility; // UtilityStore: the Utility page's lineups
let hltv; // Hltv: pro stats for the Compare page (hltv.json)
let replay3d; // Replay3d: the native 3D replay viewer (replay/)
let avatars; // AvatarStore: Steam profile pictures
let themeArt; // ThemeArt: map screenshots and team logos from the CS2 install, for the themes
let updater; // Updater: new DemoLab releases from k0valik/demo_lab on GitHub
let gallery; // Gallery: the "My highlights" web page (clips on catbox.moe)
let steamClient;
let inventory; // InventoryStore: Steam inventories and their prices
let investments;
let marketImportRunning = false;
let updating = false; // "Restart to update" was clicked: the quit must not start a second installer

// The data folder is %APPDATA%\cs2-demolab whether DemoLab runs from the source or installed (Electron
// would otherwise name it after the installed app's product name, "CS2 DemoLab").
// Dev aid: DEMOLAB_USERDATA=<folder> runs on a copy of the data folder (tests that must not touch the real one).
app.setPath('userData', process.env.DEMOLAB_USERDATA || path.join(app.getPath('appData'), 'cs2-demolab'));
perf = createPerfLog({ enabled: process.env.DEMOLAB_PERF === '1', userData: app.getPath('userData') });
perf.mark('main:app-path-set', { moduleMs: +perfElapsed().toFixed(2) });

// The app used to be called CS2 ClipMaker: its data folder (parsed demos, settings, HLAE, Steam sign-in,
// lineups) moves over once. Electron has already created the new folder, empty, by the time this runs.
(function adoptOldDataFolder() {
  const dir = app.getPath('userData');
  const old = path.join(app.getPath('appData'), 'cs2-clipmaker');
  try {
    if (!fs.existsSync(old) || fs.readdirSync(dir).length) return;
    fs.rmdirSync(dir);
    fs.renameSync(old, dir);
    try {
      fs.renameSync(path.join(dir, 'clipmaker.log'), path.join(dir, 'demolab.log'));
    } catch {}
  } catch {
    app.setPath('userData', old); // something holds a file open: keep using the old folder this time
  }
})();

// Diagnostics: crashes, unexpected quits and sign-in steps go to <userData>/demolab.log.
function log(...parts) {
  try {
    fs.appendFileSync(path.join(app.getPath('userData'), 'demolab.log'), `[${new Date().toISOString()}] ${parts.join(' ')}\n`);
  } catch {}
}
crashReporter.start({ uploadToServer: false });
process.on('uncaughtException', e => log('uncaughtException', e.stack || e));
process.on('unhandledRejection', e => log('unhandledRejection', (e && e.stack) || e));
app.on('render-process-gone', (_e, wc, d) => log('renderer gone', d.reason, d.exitCode));
app.on('child-process-gone', (_e, d) => log('child process gone', d.type, d.reason, d.exitCode));
app.on('before-quit', () => {
  if (perf.enabled) {
    perf.mark('main:before-quit', { rss: process.memoryUsage().rss });
    perf.flush();
  }
  log('app quitting');
});

function s() {
  return settings.get();
}
function refreshEnv() {
  env = steam.detect();
  const custom = steam.normalizeCs2Dir(s().cs2Dir);
  if (custom) Object.assign(env, custom);
}
function parserSource() {
  if (process.env.DEMOLAB_PARSER === 'npm') return 'npm';
  const name =
    process.platform === 'win32' && process.arch === 'x64'
      ? 'demoparser2.win32-x64-msvc.node'
      : process.platform === 'linux' && process.arch === 'x64'
        ? 'demoparser2.linux-x64-gnu.node'
        : null;
  return name && fs.existsSync(path.join(__dirname, '..', 'vendor', 'demoparser2', name)) ? 'vendored' : 'npm';
}
function currentCapabilities() {
  return capabilities({ parserSource: parserSource(), ffmpeg: !!ffmpegFound });
}
function requireCapability(name, message) {
  if (!currentCapabilities()[name]) throw new Error(message);
}
// HLAE location: sidecar-managed app-data folder (<userData>/hlae) is primary; dev checkouts can
// fall back to tools/hlae or build/hlae when present. No packaged resources/hlae and no normal-user
// path overrides (legacy settings.hlae.path is ignored and surfaced only as a warning). Explicit
// developer override is env DEMOLAB_HLAE_DIR.
function hlaeDir() {
  return resolveHlaeDir({
    userData: app.getPath('userData'),
    settings: s(),
    env: process.env,
    repoRoot: path.join(__dirname, '..'),
    isInstalled: dir => hlae.isInstalled(dir)
  });
}
function outputDir() {
  return s().outputDir || path.join(app.getPath('videos'), 'CS2 Clips');
}
function library() {
  return new Library(outputDir());
}
function mySteamId() {
  return s().steamId || env.steamUser?.steamid || '';
}
function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  perf.mark('main:create-window');
  Menu.setApplicationMenu(null);
  // Most of the screen: the dashboard and the maps are made for 1080p and 1440p.
  const area = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.max(1100, Math.round(area.width * 0.88)),
    height: Math.max(700, Math.round(area.height * 0.9)),
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#0a0e16',
    show: !process.env.DEMOLAB_HIDDEN, // dev aid: screenshots without a window popping up
    title: 'CS2 DemoLab',
    // The screenshot dev aid (below) needs painting to continue while the window is in the background.
    // DEMOLAB_HIDDEN renders offscreen: a hidden normal window repaints about once a second and misses late changes.
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: !process.env.DEMOLAB_SCREENSHOT,
      offscreen: !!process.env.DEMOLAB_HIDDEN
    }
  });
  if (process.env.DEMOLAB_HIDDEN) win.webContents.setFrameRate(30);
  // Dev aid: DEMOLAB_SIZE=2560x1440 sets the window's content size (layout checks for other monitors).
  if (process.env.DEMOLAB_SIZE) win.setContentSize(...process.env.DEMOLAB_SIZE.split('x').map(Number));
  win.on('closed', () => {
    log('main window closed');
    economyPopout?.destroy();
  });
  win.webContents.once('did-finish-load', () => perf.mark('main:did-finish-load'));
  win.webContents.once('did-fail-load', (_e, code, desc) => perf.mark('main:did-fail-load', { code, desc }));
  win.on('focus', () => win.flashFrame(false));
  win.loadFile(
    path.join(__dirname, 'renderer', 'index.html'),
    process.env.DEMOLAB_PERF === '1' ? { query: { perf: '1' } } : undefined
  );

  // Dev aid: DEMOLAB_SCREENSHOT=<file.png> saves a capture of the window after load.
  if (process.env.DEMOLAB_SCREENSHOT) {
    win.webContents.on('console-message', (_e, level, message) => {
      if (level >= 2) console.log('[renderer]', message);
    });
    win.webContents.once('did-finish-load', () =>
      setTimeout(
        async () => {
          if (process.env.DEMOLAB_EVAL) {
            await win.webContents.executeJavaScript(process.env.DEMOLAB_EVAL).catch(e => console.log('[eval]', e.message));
            await new Promise(r => setTimeout(r, 2500));
          }
          fs.writeFileSync(process.env.DEMOLAB_SCREENSHOT, (await win.webContents.capturePage()).toPNG());
          if (!process.env.DEMOLAB_KEEP_OPEN) app.quit();
        },
        +(process.env.DEMOLAB_DELAY || 6000)
      )
    );
  }
  // Dev aid: DEMOLAB_SHOTS=<plan.json> captures several pages in one run. The plan is
  // { "out": "<dir>", "shots": [{ "name": "overview", "eval": "showView('overview')", "waitFor": "state.profile", "wait": 2500 }] }.
  if (process.env.DEMOLAB_SHOTS) {
    const plan = JSON.parse(fs.readFileSync(process.env.DEMOLAB_SHOTS, 'utf8'));
    fs.mkdirSync(plan.out, { recursive: true });
    win.webContents.on('console-message', (_e, level, message) => {
      if (level >= 2) console.log('[renderer]', message);
    });
    win.webContents.once('did-finish-load', () =>
      setTimeout(
        async () => {
          for (const shot of plan.shots) {
            if (shot.eval) await win.webContents.executeJavaScript(shot.eval).catch(e => console.log(`[${shot.name}]`, e.message));
            if (shot.waitFor) {
              const until = Date.now() + (shot.timeout ?? 30000);
              let ready = false;
              while (Date.now() < until) {
                ready = await win.webContents.executeJavaScript(`Boolean(${shot.waitFor})`).catch(() => false);
                if (ready) break;
                await new Promise(r => setTimeout(r, 250));
              }
              if (!ready) console.log(`[${shot.name}] waitFor timed out`);
            }
            await new Promise(r => setTimeout(r, shot.wait ?? 2500));
            fs.writeFileSync(path.join(plan.out, `${shot.name}.png`), (await win.webContents.capturePage()).toPNG());
            console.log('shot', shot.name);
          }
          app.quit();
        },
        +(process.env.DEMOLAB_DELAY || 8000)
      )
    );
  }
}

// ---------- Demo discovery & parsing ----------

function demoFolders() {
  const dirs = [];
  if (env.csgoDir) dirs.push(path.join(env.csgoDir, 'replays'), env.csgoDir);
  dirs.push(...s().demoFolders);
  return [...new Set(dirs)].filter(d => fs.existsSync(d));
}

// When the match was played. The file date is only when it was downloaded (or last copied), so
// prefer the match time from CS2's .info file, then from the match list we downloaded it from.
const infoTimes = new Map();
function matchDate(file, st) {
  const info = file + '.info';
  try {
    const ist = fs.statSync(info);
    const key = `${info}|${ist.mtimeMs}`;
    if (!infoTimes.has(key)) {
      let t = null;
      try {
        const v = decode(fs.readFileSync(info))[2]?.[0];
        if (v) t = Number(v) * 1000;
      } catch {}
      infoTimes.set(key, t);
    }
    if (infoTimes.get(key)) return infoTimes.get(key);
  } catch {}
  return downloader?.matchTime(path.basename(file, path.extname(file))) || st.mtimeMs;
}

// Core data of a demo that was already parsed (by any path), or null.
function readCache(file) {
  return store.readCore(store.idOf(file));
}

function failMessage(f) {
  return /^rush/i.test(f.map || '')
    ? `This Rush match (${f.map}) could not be read (${f.error}), so its highlights can't be found.`
    : `Could not read this demo: ${f.error}`;
}

// Low-end PC (setting): the parser's own thread pool gets 2 threads instead of one per core. It is
// sized the first time a demo is read, so a change applies from the next start of DemoLab. Parsing
// jobs also use fewer helper threads then (lowEnd in the track and integrity workers).
function parserThreads(lowEnd) {
  if (lowEnd) process.env.RAYON_NUM_THREADS = '2';
  else delete process.env.RAYON_NUM_THREADS;
}

// Parses each demo at most once: results (and failures) are stored under the demo's content id.
// Demos are parsed one at a time so a full rescan never runs several parsers at once.
let parseQueue = Promise.resolve();
const parsing = new Map(); // id -> pending job, so two callers share one parse
function parserHealthState() {
  return buildParserHealthState({
    demos: scanDemos(),
    getFailure: id => store.failure(id),
    getHealth: id => store.health(id),
    parser: { source: parserSource(), build: parserBuild() }
  });
}

let parserHealthNotifyAt = 0;
function notifyParserHealth() {
  if (!currentCapabilities().windows) return;
  const now = Date.now();
  if (now - parserHealthNotifyAt < 60000) return;
  parserHealthNotifyAt = now;
  if (win && !win.isDestroyed() && !win.isFocused()) win.flashFrame(true);
  if (!win || win.isDestroyed() || win.isFocused() || !Notification.isSupported()) return;
  const n = new Notification({
    title: trMain('Demo parser warning'),
    body: trMain('A demo may not have been read correctly. CS2 may have updated — DemoLab’s parser may need an update.'),
    icon: auto.icon || undefined,
    silent: false
  });
  n.on('click', () => {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    send('parserHealth:open', {});
  });
  n.show();
}

function emitParserHealth(added = []) {
  const state = parserHealthState();
  send('parserHealth:update', { ...state, added });
  if (added.length) notifyParserHealth();
  return state;
}

function parseDemo(file) {
  const id = store.idOf(file);
  const cached = store.readCore(id);
  if (cached) return Promise.resolve(cached);
  const failed = store.failure(id);
  if (failed) return Promise.reject(new Error(failMessage(failed)));
  if (parsing.has(id)) return parsing.get(id);
  const job = parseQueue
    .then(
      () =>
        new Promise((resolve, reject) => {
          const w = new Worker(path.join(__dirname, 'lib', 'parseWorker.js'), { workerData: { file } });
          w.once('message', msg => {
            w.terminate();
            if (!msg.ok) {
              const f = {
                map: msg.map,
                error: msg.error,
                ...(msg.header ? { patchVersion: msg.header.patchVersion, gameDirectory: msg.header.gameDirectory } : {})
              };
              store.setFailure(id, f);
              log('parse failed', path.basename(file), msg.map || '', msg.error);
              emitParserHealth([`failure:${id}`]);
              return reject(new Error(failMessage(f)));
            }
            store.write(id, msg.data);
            const health = msg.data.health;
            if (health?.level === 'warn') {
              log('parse health warning', path.basename(file), (health.issues || []).map(issue => issue.code).join(','));
            }
            emitParserHealth(health?.level === 'warn' ? [`warning:${id}`] : []);
            resolve(msg.data.core);
          });
          w.once('error', err => {
            const f = { map: null, error: String((err && err.message) || err) };
            store.setFailure(id, f);
            log('parse worker error', path.basename(file), f.error);
            emitParserHealth([`failure:${id}`]);
            reject(new Error(failMessage(f)));
          });
        })
    )
    .finally(() => parsing.delete(id));
  parsing.set(id, job);
  parseQueue = job.catch(() => {});
  return job;
}

// Player positions for the 2D replay: built once per demo (in the same one-at-a-time queue as
// parsing), then read from <id>.track.bin.
const tracking = new Map();
async function demoTrack(file) {
  const core = await parseDemo(file);
  const id = store.idOf(file);
  const trackFile = store.trackFile(id);
  try {
    const t = unpackTrack(fs.readFileSync(trackFile));
    if (t) return t;
  } catch {}
  if (!tracking.has(id)) {
    const job = parseQueue
      .then(
        () =>
          new Promise((resolve, reject) => {
            const w = new Worker(path.join(__dirname, 'lib', 'parseWorker.js'), {
              workerData: { file, mode: 'track', core, lowEnd: s().lowEnd }
            });
            w.once('message', msg => {
              w.terminate();
              if (!msg.ok) return reject(new Error(`Could not read player positions: ${msg.error}`));
              const buf = Buffer.from(msg.data.buffer, msg.data.byteOffset, msg.data.byteLength);
              fs.writeFileSync(trackFile, buf);
              resolve(unpackTrack(buf));
            });
            w.once('error', reject);
          })
      )
      .finally(() => tracking.delete(id));
    tracking.set(id, job);
    parseQueue = job.catch(() => {});
  }
  return tracking.get(id);
}

// Map collision meshes for line of sight (see lib/geometry.js): downloaded once, the first time a
// match is checked. Without them (offline, unknown map) the check falls back on radar spotting.
let geometryJob = null;
const missingMeshes = new Set();
async function geometryDir(map) {
  const dir = path.join(app.getPath('userData'), 'geometry');
  if (meshFor(dir, map) || missingMeshes.has(map)) return dir;
  if (geometryJob) {
    await geometryJob;
    return geometryDir(map);
  }
  geometryJob = ensureGeometry(dir, net.fetch, m => log('geometry:', m), map)
    .then(() => {
      if (!meshFor(dir, map)) missingMeshes.add(map);
      return dir;
    })
    .catch(err => {
      log('geometry: unavailable', err.message);
      return null;
    })
    .finally(() => {
      geometryJob = null;
    });
  return geometryJob;
}
const meshFor = (dir, map) => dir && fs.existsSync(path.join(dir, `${map}.mesh`));

// Aim and visibility facts for the Integrity and Aim tabs: one pass over every tick, built once per
// demo (same queue), then read from <id>.integrity.json and <id>.aim.json. Progress goes to the
// renderer as integrity:progress. Facts made without map geometry are rebuilt once the geometry is there.
const checking = new Map();
async function demoIntegrity(file, { gentle = false } = {}) {
  const core = await parseDemo(file);
  const id = store.idOf(file);
  const out = store.integrityFile(id);
  const cached = store.readExtra(out, INTEGRITY_VERSION);
  const cachedAim = store.readExtra(store.aimFile(id), AIM_VERSION);
  if (cached?.los && cachedAim) return { core, facts: cached, aim: cachedAim };
  if (!checking.has(id)) {
    const job = (async () => {
      if (!meshFor(path.join(app.getPath('userData'), 'geometry'), core.map))
        send('integrity:progress', { id, progress: 0, phase: 'geometry' });
      const dir = await geometryDir(core.map);
      if (cached && cachedAim && !meshFor(dir, core.map)) return { facts: cached, aim: cachedAim };
      const run = parseQueue.then(
        () =>
          new Promise((resolve, reject) => {
            const w = new Worker(path.join(__dirname, 'lib', 'parseWorker.js'), {
              workerData: { file, mode: 'integrity', core, geometryDir: dir, lowEnd: s().lowEnd || gentle }
            });
            w.on('message', msg => {
              if (msg.progress != null) return send('integrity:progress', { id, progress: msg.progress, phase: 'demo' });
              w.terminate();
              if (!msg.ok) return reject(new Error(`Could not check this demo: ${msg.error}`));
              fs.writeFileSync(out, JSON.stringify(msg.data));
              fs.writeFileSync(store.aimFile(id), JSON.stringify(msg.aim));
              resolve({ facts: msg.data, aim: msg.aim });
            });
            w.once('error', reject);
          })
      );
      parseQueue = run.catch(() => {});
      return run;
    })().finally(() => checking.delete(id));
    checking.set(id, job);
  }
  return { core, ...(await checking.get(id)) };
}

// Money, loadouts and callouts per round (lib/rounds.js). New demos get them with the first parse;
// demos read before that get them here, in the same one-at-a-time queue (about a second each).
const roundsJobs = new Map();
async function demoRounds(file) {
  const core = await parseDemo(file);
  const id = store.idOf(file);
  const cached = store.readExtra(store.roundsFile(id), ROUNDS_VERSION);
  if (cached) return cached;
  if (!roundsJobs.has(id)) {
    const job = parseQueue
      .then(
        () =>
          new Promise((resolve, reject) => {
            const w = new Worker(path.join(__dirname, 'lib', 'parseWorker.js'), { workerData: { file, mode: 'rounds', core } });
            w.once('message', msg => {
              w.terminate();
              if (!msg.ok) return reject(new Error(`Could not read the money and positions: ${msg.error}`));
              fs.writeFileSync(store.roundsFile(id), JSON.stringify(msg.data));
              resolve(msg.data);
            });
            w.once('error', reject);
          })
      )
      .finally(() => roundsJobs.delete(id));
    roundsJobs.set(id, job);
    parseQueue = job.catch(() => {});
  }
  return roundsJobs.get(id);
}

// The killers' crosshair before each kill (lib/killMoves.js, the Flick and Lucky tags). New demos get it with
// the first parse; demos read before that get it here, in the same queue (well under a second each).
const movesJobs = new Map();
async function demoMoves(file) {
  const core = await parseDemo(file);
  const id = store.idOf(file);
  const cached = store.readExtra(store.movesFile(id), MOVES_VERSION);
  if (cached) return cached;
  if (!movesJobs.has(id)) {
    const job = parseQueue
      .then(
        () =>
          new Promise((resolve, reject) => {
            const w = new Worker(path.join(__dirname, 'lib', 'parseWorker.js'), {
              workerData: { file, mode: 'moves', core, shots: store.readEvents(id)?.shots || null }
            });
            w.once('message', msg => {
              w.terminate();
              if (!msg.ok) return reject(new Error(`Could not read the kills' crosshair moves: ${msg.error}`));
              fs.writeFileSync(store.movesFile(id), JSON.stringify(msg.data));
              resolve(msg.data);
            });
            w.once('error', reject);
          })
      )
      .finally(() => movesJobs.delete(id));
    movesJobs.set(id, job);
    parseQueue = job.catch(() => {});
  }
  return movesJobs.get(id);
}

// Raw player state at the ticks before each kill (highlight candidates). New demos get it with the
// first parse; demos read before that get it here, in the same one-at-a-time queue.
const snapshotJobs = new Map();
async function demoSnapshots(file) {
  const core = await parseDemo(file);
  const id = store.idOf(file);
  const cached = store.readExtra(store.snapshotsFile(id), SNAPSHOT_VERSION);
  if (cached) return cached;
  if (!snapshotJobs.has(id)) {
    const job = parseQueue
      .then(
        () =>
          new Promise((resolve, reject) => {
            const w = new Worker(path.join(__dirname, 'lib', 'parseWorker.js'), { workerData: { file, mode: 'snapshots', core } });
            w.once('message', msg => {
              w.terminate();
              if (!msg.ok) return reject(new Error(`Could not read the round state: ${msg.error}`));
              fs.writeFileSync(store.snapshotsFile(id), JSON.stringify(msg.data));
              resolve(msg.data);
            });
            w.once('error', reject);
          })
      )
      .finally(() => snapshotJobs.delete(id));
    snapshotJobs.set(id, job);
    parseQueue = job.catch(() => {});
  }
  return snapshotJobs.get(id);
}

// Ranks and crosshair codes of the players (lib/playerMeta.js). New demos get them with the first parse; demos
// read before that get them here, in the same queue (a fraction of a second each).
const metaJobs = new Map();
async function demoMeta(file) {
  const core = await parseDemo(file);
  const id = store.idOf(file);
  const cached = store.readExtra(store.metaFile(id), META_VERSION);
  if (cached) return cached;
  if (!metaJobs.has(id)) {
    const job = parseQueue
      .then(
        () =>
          new Promise((resolve, reject) => {
            const w = new Worker(path.join(__dirname, 'lib', 'parseWorker.js'), { workerData: { file, mode: 'meta', core } });
            w.once('message', msg => {
              w.terminate();
              if (!msg.ok) return reject(new Error(`Could not read the ranks: ${msg.error}`));
              fs.writeFileSync(store.metaFile(id), JSON.stringify(msg.data));
              resolve(msg.data);
            });
            w.once('error', reject);
          })
      )
      .finally(() => metaJobs.delete(id));
    metaJobs.set(id, job);
    parseQueue = job.catch(() => {});
  }
  return metaJobs.get(id);
}

// Per demo, the kills' crosshair (moves file) and reaction (aim facts) for the Flick, Lucky and Fast reaction tags.
// Kept in memory while neither file changes; a demo without them just gets neither tag.
const killFacts = new Map();
function killFactsOf(id, core) {
  const mtime = f => {
    try {
      return fs.statSync(f).mtimeMs;
    } catch {
      return 0;
    }
  };
  const movesF = store.movesFile(id),
    aimF = store.aimFile(id),
    key = `${mtime(movesF)}|${mtime(aimF)}`;
  const hit = killFacts.get(id);
  if (hit?.key === key && hit.core === core) return hit;
  const moves = store.readExtra(movesF, MOVES_VERSION);
  const aim = aimFactsOf(id);
  let reactions = null;
  try {
    reactions = aim ? reactionsOf(aim, core) : null;
  } catch {}
  const v = { key, core, moves: moves?.sweep?.length === core.kills.length ? moves : null, reactions };
  killFacts.set(id, v);
  return v;
}

// Watch/Practice command builders and the session manager live in lib/hlaeSession.js.

async function demoData(file) {
  let core = await parseDemo(file);
  let events = store.readEvents(store.idOf(file));
  if (!events) {
    // Only the events file is gone (deleted by hand?): read the demo again.
    store.forget(store.idOf(file));
    core = await parseDemo(file);
    events = store.readEvents(store.idOf(file));
  }
  return { core, events };
}

// Cached replay/preview payload: parsed facts + events + packed position track.
async function replayPayload(file) {
  const { core, events } = await demoData(file);
  const track = await demoTrack(file);
  return buildReplayPayload({ core, events, track });
}

// Heatmap points per demo and player (null = everyone), kept in memory: the "all matches on this map"
// view and the Maps page reuse them.
const heatCache = new Map();
function heatOf(id, steamid) {
  const key = id + '|' + (steamid || 'all');
  if (heatCache.has(key)) return heatCache.get(key);
  const core = store.readCore(id),
    events = store.readEvents(id);
  if (!core || !events) return null;
  const pts = heatPoints(core, events, steamid);
  heatCache.set(key, pts);
  if (heatCache.size > 200) heatCache.delete(heatCache.keys().next().value);
  return pts;
}

// Every .dem in the demo folders, with its content id (one entry per file, so a copied demo appears twice).
function scanDemos() {
  const out = [];
  const seen = new Set();
  for (const dir of demoFolders()) {
    for (const name of fs.readdirSync(dir)) {
      if (!/\.dem$/i.test(name) || TRAINING_DEMO.test(name)) continue;
      const file = path.join(dir, name);
      if (seen.has(file.toLowerCase())) continue;
      seen.add(file.toLowerCase());
      let st;
      try {
        st = fs.statSync(file);
      } catch {
        continue;
      }
      if (!st.isFile()) continue;
      let id;
      try {
        id = store.idOf(file, st);
      } catch {
        continue;
      }
      out.push({
        id,
        path: file,
        name,
        folder: dir,
        size: st.size,
        mtime: st.mtimeMs,
        date: matchDate(file, st),
        customName: store.name(id)
      });
    }
  }
  return out.sort((a, b) => b.date - a.date);
}

// My numbers in one demo, computed once from the stored facts and kept in derived.json.
function summaryOf(id, steamid) {
  const key = id + '|' + steamid;
  const cached = store.derived(key, PROFILE_VERSION);
  if (cached !== undefined) return cached;
  const core = store.readCore(id),
    events = core && store.readEvents(id);
  if (!core || !events) return undefined; // not parsed yet
  const value = matchSummary(core, events, steamid);
  store.setDerived(key, PROFILE_VERSION, value);
  return value;
}

// Where I played each round (Maps page) and my aim counts (overview): also computed once per demo and
// kept in derived.json, but only once the extra facts they come from exist. The aim summary version
// includes AIM_VERSION so a changed aim definition never reuses a stale derived aggregate.
const POS_VERSION = 1,
  AIM_SUM_VERSION = 3,
  aimDerivedVersion = `${AIM_SUM_VERSION}.${AIM_VERSION}`;
function positionsOf(id, steamid) {
  const key = `pos|${id}|${steamid}`;
  const cached = store.derived(key, POS_VERSION);
  if (cached !== undefined) return cached;
  const facts = store.readExtra(store.roundsFile(id), ROUNDS_VERSION);
  const core = facts && store.readCore(id),
    events = core && store.readEvents(id);
  if (!events) return undefined;
  const value = roundPositions(core, events, facts, steamid);
  store.setDerived(key, POS_VERSION, value);
  return value;
}
function aimSummaryOf(id, steamid) {
  const key = `aim|${id}|${steamid}`;
  const cached = store.derived(key, aimDerivedVersion);
  if (cached !== undefined) return cached;
  const facts = store.readExtra(store.aimFile(id), AIM_VERSION);
  if (!facts) return undefined;
  const value = aimTotals(facts, steamid);
  store.setDerived(key, aimDerivedVersion, value);
  return value;
}

// A player's death review in one demo (lib/deaths.js), kept in derived.json. undefined while the round
// facts it needs (positions and grenades at each kill) don't exist yet; redone once the match is measured,
// as the aim facts add who saw whom.
function deathsOf(id, steamid) {
  const key = `dth|${id}|${steamid}`;
  const aim = store.readExtra(store.aimFile(id), AIM_VERSION);
  const hasAim = !!aim;
  const version = `${DEATHS_VERSION}.${AIM_VERSION}`;
  const cached = store.derived(key, version);
  if (cached !== undefined && (cached === null || !!cached.measured === hasAim)) return cached;
  const facts = store.readExtra(store.roundsFile(id), ROUNDS_VERSION);
  const core = facts && store.readCore(id),
    events = core && store.readEvents(id);
  if (!events) return undefined;
  const value = reviewDeaths(core, events, facts, aim, steamid);
  store.setDerived(key, version, value);
  return value;
}
// Everyone's numbers in one demo, for the Compare page's "your lobbies" benchmark (percentiles over every
// player of every demo you have). One row per player:
//   [steamid, rounds, rating, kills, deaths, assists, damage, kastRounds, hsKills, firstKills, firstDeaths,
//    tradeKills, utilityDamage, enemiesFlashed, multi-kill rounds, clutches won, clutches played, won (1/0),
//    death tags {tag: n} or null when the round facts aren't there yet, utility (UTIL_FIELDS of
//    lib/utilityStats.js) or null, rank type (11 Premier, 12 Competitive, 7 Wingman, 0 none), rank]
const LOBBY_VERSION = 3;
function lobbyOf(id) {
  const key = `lob|${id}`;
  const hasFacts = !!store.readExtra(store.roundsFile(id), ROUNDS_VERSION);
  const meta = store.readExtra(store.metaFile(id), META_VERSION);
  const cached = store.derived(key, LOBBY_VERSION);
  if (cached !== undefined && (cached === null || ((cached.deaths || !hasFacts) && (cached.ranks || !meta)))) return cached;
  const core = store.readCore(id),
    events = core && store.readEvents(id);
  if (!events) return undefined;
  const st = buildMatchStats(core, events, null);
  const util = utilityStats(core, events);
  const facts = hasFacts ? store.readExtra(store.roundsFile(id), ROUNDS_VERSION) : null;
  const rows = [];
  for (const t of st.teams) {
    for (const p of t.players) {
      let tags = null;
      if (facts) {
        tags = {};
        for (const d of reviewDeaths(core, events, facts, null, p.steamid)?.deaths || [])
          for (const g of d.tags) tags[g] = (tags[g] || 0) + 1;
      }
      const other = st.teams.find(x => x !== t);
      rows.push([
        p.steamid,
        p.rounds,
        p.rating == null ? null : Math.round(p.rating * 1000) / 1000,
        p.kills,
        p.deaths,
        p.assists,
        p.damage,
        p.kastRounds,
        p.hsKills,
        p.firstKills,
        p.firstDeaths,
        p.tradeKills,
        p.utilityDamage,
        p.enemiesFlashed,
        Object.values(p.multi).reduce((a, b) => a + b, 0),
        p.clutches.won,
        p.clutches.played,
        t.score > (other?.score ?? 0) ? 1 : 0,
        tags,
        util[p.steamid] || null,
        meta?.players[p.steamid]?.rankType || 0,
        meta?.players[p.steamid]?.rank || 0
      ]);
    }
  }
  const value = { map: core.map, mode: gameMode(core), deaths: !!facts, ranks: !!meta, rows };
  store.setDerived(key, LOBBY_VERSION, value);
  return value;
}

// A player's rank and crosshair in one demo: { rankType, rank, wins, ifWin, ifLoss, crosshair: code,
// xhair: decoded (lib/crosshair.js) } or null when the demo's meta pass hasn't run.
const metaCache = new Map();
function metaOf(id, steamid) {
  const f = store.metaFile(id);
  let m = metaCache.get(id);
  if (m === undefined) {
    m = store.readExtra(f, META_VERSION);
    if (m) metaCache.set(id, m);
  }
  const p = m?.players[steamid];
  if (!p) return null;
  return { ...p, xhair: decodeCrosshair(p.crosshair) };
}

// Per tag, how many of the deaths have it (for the overview, which adds matches up).
function deathCounts(v) {
  if (!v) return null;
  const tags = {};
  for (const d of v.deaths) for (const t of d.tags) tags[t] = (tags[t] || 0) + 1;
  return { n: v.deaths.length, measured: v.measured, tags };
}

// A player's weapon numbers in one demo for the Aim page, per side and weapon (from the Weapons tab rows),
// also kept in derived.json. null when they didn't play in it, undefined when it isn't parsed yet.
//   rows: [side, weapon, kills, hs, wall, smoke, noscope, blind, air, distSum, distN, dmg, hits, bodyHits,
//          headHits, shotHits, shots, groups {hitgroup: [hits, dmg]}]
const WEAPON_SUM_VERSION = 1;
function weaponTotalsOf(id, steamid) {
  const key = `wpn|${id}|${steamid}`;
  const cached = store.derived(key, WEAPON_SUM_VERSION);
  if (cached !== undefined) return cached;
  const core = store.readCore(id),
    events = core && store.readEvents(id);
  if (!events) return undefined;
  let value = null;
  if (core.players.some(p => p.steamid === steamid)) {
    const v = buildWeapons(core, events);
    const by = new Map();
    const row = (side, w) =>
      by.get(`${side}|${w}`) || by.set(`${side}|${w}`, [side, w, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, {}]).get(`${side}|${w}`);
    for (const [, id2, side, w, flags, dist] of v.kills) {
      if (id2 !== steamid) continue;
      const r = row(side, w);
      r[2]++;
      for (let b = 0; b < 6; b++) if (flags & (1 << b)) r[3 + b]++;
      if (dist != null) {
        r[9] += dist;
        r[10]++;
      }
    }
    for (const [, id2, side, w, group, dmg, , first] of v.hits) {
      if (id2 !== steamid) continue;
      const r = row(side, w);
      r[11] += dmg;
      r[12]++;
      if (group !== 'generic') {
        r[13]++;
        r[15] += first;
        if (group === 'head') r[14]++;
        const g = (r[17][group] ||= [0, 0]);
        g[0]++;
        g[1] += dmg;
      }
    }
    for (const [, id2, side, w, n] of v.shots) if (id2 === steamid) row(side, w)[16] += n;
    for (const r of by.values()) r[9] = Math.round(r[9] * 10) / 10;
    value = { map: core.map, rows: [...by.values()] };
  }
  store.setDerived(key, WEAPON_SUM_VERSION, value);
  return value;
}

// Demos read before the round facts existed get them in the background; the renderer reloads the
// profile once they are done.
let roundsFill = null;
const roundsFailed = new Set(); // demo ids whose round facts could not be read (not retried until restart)
const movesFailed = new Set(); // same, for the kills' crosshair moves
const needsMoves = id => !movesFailed.has(id) && !store.readExtra(store.movesFile(id), MOVES_VERSION);
const metaFailed = new Set(); // same, for the ranks and crosshair codes
const needsMeta = id => !metaFailed.has(id) && !store.readExtra(store.metaFile(id), META_VERSION);
function fillRounds(files) {
  files = files.filter(f => !roundsFailed.has(store.idOf(f)) || needsMoves(store.idOf(f)) || needsMeta(store.idOf(f)));
  if (roundsFill || !files.length) return;
  let added = 0;
  roundsFill = (async () => {
    for (const f of files) {
      if (!roundsFailed.has(store.idOf(f)))
        try {
          await demoRounds(f);
          added++;
        } catch (e) {
          roundsFailed.add(store.idOf(f));
          log('rounds failed', path.basename(f), e.message);
        }
      try {
        if (needsMoves(store.idOf(f))) {
          await demoMoves(f);
          added++;
        }
      } catch (e) {
        movesFailed.add(store.idOf(f));
        log('moves failed', path.basename(f), e.message);
      }
      try {
        if (needsMeta(store.idOf(f))) {
          await demoMeta(f);
          added++;
        }
      } catch (e) {
        metaFailed.add(store.idOf(f));
        log('meta failed', path.basename(f), e.message);
      }
    }
  })().finally(() => {
    roundsFill = null;
    if (added) send('profile:changed', {});
  });
}

// "Analyze aim" on the overview: the tick pass for every match of the shown player (me by default) that
// doesn't have it yet, one by one.
let aimBatch = null;
function aimBatchStatus() {
  return aimBatch
    ? {
        running: true,
        total: aimBatch.total,
        done: aimBatch.done,
        current: aimBatch.current,
        steamid: aimBatch.steamid,
        stopping: aimBatch.cancelled
      }
    : { running: false };
}
async function runAimBatch(steamid) {
  const me = steamid || mySteamId();
  const seen = new Set();
  const todo = scanDemos().filter(d => {
    if (seen.has(d.id)) return false;
    seen.add(d.id);
    return summaryOf(d.id, me) && !store.readExtra(store.aimFile(d.id), AIM_VERSION);
  });
  aimBatch = { total: todo.length, done: 0, current: null, cancelled: false, steamid: me };
  send('aim:batch', aimBatchStatus());
  try {
    for (const d of todo) {
      if (aimBatch.cancelled) break;
      aimBatch.current = d.id;
      send('aim:batch', aimBatchStatus());
      try {
        await demoIntegrity(d.path);
      } catch (e) {
        log('aim batch:', path.basename(d.path), e.message);
      }
      aimBatch.done++;
      send('aim:batch', aimBatchStatus());
    }
  } finally {
    const { cancelled, done, total } = aimBatch;
    aimBatch = null;
    send('aim:batch', { running: false, finished: true, stopped: cancelled && done < total, done, total });
  }
}

// ---------- New matches: read, measure and announce ----------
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
  settings.update({ autoProcess: { lastScan: Date.now() } });
  setInterval(() => settings.update({ autoProcess: { lastScan: Date.now() } }), 10 * 60000);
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
    auto.timers.set(key, setTimeout(poll, 2000));
  };
  auto.timers.set(key, setTimeout(poll, 1500));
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
  const os = require('os');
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

// Local-corpus baseline (lib/communityBaseline.js): pooled geometry-backed aim facts from every
// parsed local demo, cached in derived.json with a signature of the demo/aim-fact set. Local-only:
// no network or uploads. Review flags are derived from it at read time and merged into the same
// candidate pool as normal highlights.
const baselineCache = { key: null, baseline: null };
const aimFactsCache = new Map();
function aimFactsOf(id) {
  const file = store.aimFile(id);
  let stamp = 0;
  try {
    const st = fs.statSync(file);
    stamp = `${st.mtimeMs}:${st.size}`;
  } catch {}
  const hit = aimFactsCache.get(id);
  if (hit && hit.stamp === stamp) return hit.aim;
  const aim = stamp ? store.readExtra(file, AIM_VERSION) : null;
  aimFactsCache.set(id, { stamp, aim });
  return aim;
}
function coreNameOf(steamid) {
  for (const d of scanDemos()) {
    const core = store.readCore(d.id);
    const p = core?.players?.find(x => x.steamid === steamid);
    if (p?.name) return p.name;
  }
  return null;
}
function baselineSync() {
  const seen = new Set();
  const demos = [];
  const stamps = [];
  for (const d of scanDemos()) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    const core = store.readCore(d.id);
    if (!core) continue;
    const aim = aimFactsOf(d.id);
    const aimStamp = aim ? aimFactsCache.get(d.id)?.stamp || 'a' : '-';
    demos.push({ id: d.id, core, aim });
    stamps.push(`${d.id}:${aimStamp}:${core.version || 0}`);
  }
  stamps.sort();
  const hash = require('crypto').createHash('sha1').update(stamps.join('|')).digest('hex').slice(0, 16);
  const version = `${BASELINE_VERSION}.${AIM_VERSION}.${hash}`;
  if (baselineCache.key === version) return baselineCache.baseline;
  let baseline = store.derived('community-baseline', version);
  if (!baseline) {
    baseline = buildBaseline({ demos });
    store.setDerived('community-baseline', version, baseline);
  }
  baselineCache.key = version;
  baselineCache.baseline = baseline;
  return baseline;
}

// One raw candidate pool per demo, built from the cached raw facts and kept in memory. Ranking is
// applied per selected player/stack at read time, so weight/threshold edits never reparse a demo.
const candidatePools = new Map();
// Snapshot file metadata (stamp + schema version) so cache-hit checks don't re-read/parse the large
// <id>.snapshots.json on every demos:list/queue call. The parsed payload is only read when building a pool.
const snapshotMeta = new Map();
const fileStamp = file => {
  try {
    const st = fs.statSync(file);
    return `${st.mtimeMs}|${st.size}`;
  } catch {
    return null;
  }
};
function snapshotMetaOf(id) {
  const file = store.snapshotsFile(id);
  const stamp = fileStamp(file);
  if (!stamp) return null;
  const hit = snapshotMeta.get(id);
  if (hit && hit.stamp === stamp) return hit;
  let version = 0;
  // The snapshots file is large; its version is the first JSON field, so read only the head.
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(64);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      const m = /"version":(\d+)/.exec(buf.toString('utf8', 0, n));
      if (m) version = Number(m[1]);
      else version = (JSON.parse(fs.readFileSync(file, 'utf8')).version || 0);
    } finally {
      fs.closeSync(fd);
    }
  } catch {}
  const meta = { stamp, version };
  snapshotMeta.set(id, meta);
  return meta;
}
function readSnapshots(id) {
  const file = store.snapshotsFile(id);
  const stamp = fileStamp(file);
  if (!stamp) return null;
  const data = store.readExtra(file, SNAPSHOT_VERSION);
  if (data) snapshotMeta.set(id, { stamp, version: data.version });
  return data;
}
function candidatePoolKey(id, core) {
  const meta = snapshotMetaOf(id);
  if (!meta || meta.version !== SNAPSHOT_VERSION) return null;
  const facts = killFactsOf(id, core);
  return { key: `${CANDIDATES_VERSION}|${core.version || 0}|${facts.key}|${meta.stamp}|${meta.version}`, facts };
}
function candidatePoolSync(id, core) {
  if (!core) return null;
  const info = candidatePoolKey(id, core);
  if (!info) return null;
  const aim = aimFactsOf(id);
  const baseline = aim ? baselineSync() : null;
  // Keep the perf-friendly base key for cached list lookups, but include community-baseline/aim
  // review inputs so flag merges invalidate correctly when those derived facts change. Without aim
  // facts no baseline flags are merged, so building the baseline cache elsewhere (Match tab) must
  // not invalidate every already-built candidate pool.
  const baselineKey = aim && baseline ? baselineCache.key || '-' : '-';
  const key = `${info.key}|${REVIEW_FLAGS_VERSION}|${BASELINE_VERSION}|${baselineKey}|${aim ? 'a' : '-'}`;
  const hit = candidatePools.get(id);
  if (hit?.key === key) return hit.pool;
  const events = store.readEvents(id);
  const snapshots = readSnapshots(id);
  if (!events || !snapshots) return null;
  let pool = buildDemoCandidatePool({
    demoId: id,
    core,
    events,
    snapshots,
    moves: info.facts.moves,
    reactions: info.facts.reactions
  });
  if (aim && baseline) {
    const flags = deriveReviewEvents({ baseline, demoId: id, core, aim });
    if (flags.length) pool = mergeReviewFlags(pool, flags, { core, demoId: id, tickrate: core.tickrate || 64 });
  }
  candidatePools.set(id, { key, baseKey: info.key, pool });
  return pool;
}
// Fast path for list/refresh callers: reuse an already-built pool, never block on building one.
function candidatePoolCached(id, core) {
  if (!core) return null;
  const hit = candidatePools.get(id);
  if (!hit) return null;
  const info = candidatePoolKey(id, core);
  return info && hit.baseKey === info.key ? hit.pool : null;
}

async function candidatePoolOf(file, core) {
  const data = core || (await parseDemo(file));
  const id = store.idOf(file);
  const snap = snapshotMetaOf(id);
  if (!snap || snap.version !== SNAPSHOT_VERSION) {
    try {
      await demoSnapshots(file);
    } catch (e) {
      log('snapshots failed', path.basename(file), e.message);
    }
  }
  if (!store.readExtra(store.movesFile(id), MOVES_VERSION)) {
    try {
      await demoMoves(file);
    } catch (e) {
      log('moves failed', path.basename(file), e.message);
    }
  }
  const ready = candidatePoolSync(id, data);
  if (ready) return ready;
  const events = store.readEvents(id);
  if (!events) return [];
  const facts = killFactsOf(id, data);
  return buildDemoCandidatePool({
    demoId: id,
    core: data,
    events,
    snapshots: { version: 0, rows: [] },
    moves: facts.moves,
    reactions: facts.reactions
  });
}

function analysisFromPool(file, data, pool, steamid) {
  const id = steamid && (data.players.some(p => p.steamid === steamid) || data.rounds.some(r => r.roster?.[steamid])) ? steamid : null;
  const result = {
    path: file,
    map: data.map,
    server: data.server,
    rounds: data.rounds.length,
    players: data.players,
    playerFound: false
  };
  if (!id) return result;
  const ranked = pool ? rankForStack(pool, [id]) : [];
  const info = playerStats(data, id);
  const participant = participantsOf(data).find(p => p.steamid === id);
  return {
    ...result,
    playerFound: true,
    player: info.player || { steamid: id, name: participant?.name || id },
    stats: info.stats,
    score: matchScore(data, id),
    highlights: ranked.map(c => toHighlightView(c, { tickrate: data.tickrate || 64, clipTiming: ClipTiming.normalize(s().clipTiming) }))
  };
}

async function analysis(file, data, steamid) {
  const pool = steamid ? await candidatePoolOf(file, data) : [];
  return analysisFromPool(file, data, pool, steamid);
}

// Resolve a stored candidate id back to its presentation/recording view. Used by queue recording
// and by clip context/kill-time export instead of re-running the retired legacy detector.
async function candidateViewOf(file, data, candidateId) {
  const pool = await candidatePoolOf(file, data);
  const raw = pool.find(c => c.id === candidateId);
  if (!raw) return null;
  const ranked = rankForStack([raw], null);
  return toHighlightView(ranked[0], { tickrate: data.tickrate || 64, clipTiming: ClipTiming.normalize(s().clipTiming) });
}

// ---------- Training ----------
// A session runs in the HLAE CS2 (lib/training.js) while a demo records it; once it ends the demo is
// moved to <userData>/training/demos and read (lib/drillStats.js), and the result joins history.json
// (the full engagement and death lists go to sessions/<id>.json).
let training = null; // the running session: { plan, cancelled, status }
let gsi = null;
const TRAINING_DEMOS_KEPT = 30;
// CS2 writes the sessions' demos next to the user's own (csgo/): never list or auto-read them as matches.
const TRAINING_DEMO = /^demolab_training_/i;
const DRILL_PAIRS_VERSION = 1;

function trainingDir(...parts) {
  const dir = path.join(app.getPath('userData'), 'training');
  for (const d of ['sessions', 'demos']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  return path.join(dir, ...parts);
}
let scenariosStore = null;
const scenarios = () => scenariosStore || (scenariosStore = new Scenarios(trainingDir()));
// Where players stand on a map in the user's demos ([x, y, z]): which floor a spot of the editor is on.
function standPoints(map) {
  const out = [];
  for (const a of anglesOf(map).list) out.push(a.bot, a.me);
  return out;
}
function trainingHistory() {
  try {
    return JSON.parse(fs.readFileSync(trainingDir('history.json'), 'utf8'));
  } catch {
    return [];
  }
}
function saveHistory(list) {
  fs.writeFileSync(trainingDir('history.json'), JSON.stringify(list));
}
function workshopDir(id) {
  const dir = env.cs2Dir && path.join(env.cs2Dir, '..', '..', 'workshop', 'content', '730', id);
  return dir && fs.existsSync(dir) && fs.readdirSync(dir).some(f => /\.vpk$/i.test(f)) ? dir : null;
}
function gsiServer() {
  if (!gsi) {
    let t = s().training;
    if (!t.gsiToken) t = settings.update({ training: { gsiToken: newToken() } }).training;
    gsi = new Gsi({ port: t.gsiPort, token: t.gsiToken, log });
  }
  return gsi;
}

// The kills of every demo usable as training angles (drills.js), per map. Read once per demo and
// kept in derived.json; the grouped angles stay in memory until a new demo appears.
let anglesCache = null;
function anglePairsAll() {
  const me = mySteamId();
  const demos = scanDemos();
  const key = `${me}|${demos.length}|${demos[0]?.id || ''}`;
  if (anglesCache?.key === key) return anglesCache;
  const byMap = new Map();
  const seen = new Set();
  for (const d of demos) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    const k = `drill|${d.id}|${me}`;
    let v = store.derived(k, DRILL_PAIRS_VERSION);
    if (v === undefined) {
      const core = store.readCore(d.id);
      if (!core) continue;
      v = { map: core.map, pairs: anglePairs(core, me) };
      store.setDerived(k, DRILL_PAIRS_VERSION, v);
    }
    const e = byMap.get(v.map) || byMap.set(v.map, { demos: 0, pairs: [] }).get(v.map);
    e.demos++;
    for (const p of v.pairs) e.pairs.push(p);
  }
  anglesCache = { key, byMap, grouped: new Map() };
  return anglesCache;
}
function anglesOf(map) {
  const all = anglePairsAll();
  const e = all.byMap.get(map);
  if (!e) return { demos: 0, list: [] };
  if (!all.grouped.has(map)) all.grouped.set(map, angles(e.pairs));
  return { demos: e.demos, list: all.grouped.get(map) };
}
function trainingMaps() {
  const out = [];
  for (const [map, e] of anglePairsAll().byMap) {
    if (!/^(de|cs)_/.test(map)) continue;
    out.push({ map, demos: e.demos, kills: e.pairs.length, mine: e.pairs.reduce((n, p) => n + p[6], 0) });
  }
  return out.sort((a, b) => b.demos - a.demos);
}
// The map's collision mesh when it's already on disk (Integrity downloads them): hides the start spots.
let meshCache = null;
function meshOf(map) {
  if (meshCache?.map !== map || !meshCache.geo) {
    let geo = null;
    try {
      geo = loadGeometry(path.join(app.getPath('userData'), 'geometry'), map);
    } catch (e) {
      log('training: mesh', e.message);
    }
    meshCache = { map, geo };
  }
  return meshCache.geo;
}

async function startTraining(req) {
  if (training) throw new Error('A training session is already running.');
  if (recorder) throw new Error('A recording is running. Wait until it has finished.');
  if (watching) throw new Error('CS2 is still busy with the previous request. Wait a moment.');
  if (!cs2Ownership.canClaim('training')) throw new Error('CS2 is still busy with the previous request. Wait a moment.');
  cs2Ownership.claim('training');
  let handedOff = false;
  try {
  if (!env.csgoDir) throw new Error('CS2 installation not found. Set it in Settings.');
  const missing = hlae.missingFiles(hlaeDir());
  if (missing.length)
    throw new Error(
      `HLAE_MISSING: Training in CS2 needs HLAE, which is not installed or incomplete in ${hlaeDir()} (missing: ${missing.join(', ')}). Install it from Settings → Recording (Install recording components).`
    );
  const drill = req.drill;
  const def = DRILLS[drill];
  if (!def) throw new Error('Unknown drill.');
  const cfg = s().training;
  const options = {
    weapon: req.weapon || cfg.weapon,
    botWeapon: req.botWeapon || cfg.botWeapon,
    difficulty: req.difficulty ?? cfg.difficulty,
    hsOnly: !!req.hsOnly,
    pistol: req.pistol || cfg.pistol,
    nades: Array.isArray(req.nades) ? req.nades : cfg.nades || [],
    armor: req.armor ?? cfg.armor
  };
  settings.update({
    training: {
      weapon: options.weapon,
      botWeapon: options.botWeapon,
      difficulty: options.difficulty,
      pistol: options.pistol,
      nades: options.nades,
      armor: options.armor,
      source: req.source || cfg.source
    }
  });
  let map = req.map,
    parts = [],
    scenario = null,
    list = null,
    mix = null;
  if (drill === 'scenario' && req.mixMap) {
    // a map's mix: every scenario of the map, a random one each rep
    map = req.mixMap;
    list = scenarios()
      .list()
      .filter(x => x.map === map);
    if (!list.length) throw new Error(`No scenario on ${map} yet.`);
    mix = {
      reps: Math.max(1, Math.min(50, Math.round(req.reps || 10))),
      firstTo: Math.max(0, Math.min(16, Math.round(req.firstTo || 0))),
      seconds: 45
    };
    scenario = { id: `mix_${map}`, name: `${map.replace(/^de_/, '').replace(/^./, c => c.toUpperCase())} mix` };
  } else if (drill === 'scenario') {
    scenario = scenarios().get(req.scenarioId);
    if (!scenario) throw new Error('This scenario is gone.');
    map = scenario.map;
    if (req.reps) scenario.options.reps = Math.max(1, Math.min(50, Math.round(req.reps)));
  }
  if (drill === 'scenario') {
    const geo = meshOf(map);
    for (const x of list || [scenario]) for (const b of x.bots) b.jiggleAt = jigglePoints(geo, b);
    // one rep per scenario for the demo's reading (a rep is found by the start spot I land on)
    // Mix subsets vary at the same start spot: omit targets rather than score bots that weren't there.
    parts = [
      {
        drill,
        reps: (list || [scenario]).map(x => ({ me: x.me.pos, bots: list?.length > 1 ? [] : x.bots.map(b => b.pos), smokes: x.smokes }))
      }
    ];
  } else if (def.free) {
    map = def.map;
    if (!workshopDir(def.workshop))
      throw new Error(`WORKSHOP_MISSING: Subscribe to ${def.mapTitle} on the Steam Workshop first (Steam downloads it), then try again.`);
  } else {
    if (!/^[a-z0-9_]+$/i.test(map || '')) throw new Error('Pick a map.');
    const { list } = anglesOf(map);
    const geo = meshOf(map);
    const source = req.source || 'both';
    parts = [{ drill, reps: buildReps(drill, list, { source, geo, max: Math.max(3, Math.min(30, req.count || 12)) }) }];
    if (!parts.length || !parts.some(p => p.reps.length))
      throw new Error(`Not enough kills on ${map} in your demos yet for this drill. Play or download a few matches on it.`);
  }
  const plan = { drill, map, source: req.source || 'both', options, parts, scenario, ...(list ? { scenarios: list, mix } : {}) };
  const g = gsiServer();
  try {
    await g.start();
  } catch (e) {
    log('training: game state server', e.message);
  }
  let gsiNew = false;
  try {
    gsiNew = g.install(env.csgoDir);
  } catch (e) {
    log('training: could not install the game state config', e.message);
  }
  const run = { plan, cancelled: false, status: { drill, map, phase: 'starting', gsiNew } };
  training = run;
  syncFinishKey();
  const status = st => {
    run.status = { ...run.status, ...st, drill, map };
    send('training:update', run.status);
  };
  status({});
  (async () => {
    try {
      const session = await sessions.session();
      const res = await runTraining(plan, {
        session,
        gsi: g,
        csgoDir: env.csgoDir,
        log,
        status,
        cancelled: () => run.cancelled,
        loadMap: (m, cmd) => loadMap(session, m, cmd, () => run.cancelled)
      });
      // the practice server setup (lineups) has to be applied again after this
      sessions.viewer.map = null;
      sessions.viewer.demo = null;
      syncFinishKey();
      if (!res) return status({ phase: 'cancelled' });
      status({ phase: 'analyzing', message: 'Reading the training demo…' });
      status({ phase: 'done', result: await finishTraining(plan, res) });
    } catch (e) {
      log('training: failed', e.message);
      status({ phase: 'error', error: e.message });
    } finally {
      training = null;
      syncFinishKey();
      cs2Ownership.release('training');
      send('training:update', run.status);
    }
  })();
  handedOff = true;
  return true;
  } catch (error) {
    if (!handedOff) cs2Ownership.release('training');
    throw error;
  }
}

// Recording a scenario in CS2 (runRecorder): keys mark the bots and my start, the result is saved as a
// scenario (or handed to the editor unsaved when it misses something) to fine-tune on the 2D map.
async function startRecorder(map) {
  if (training) throw new Error('A training session is already running.');
  if (recorder) throw new Error('A recording is running. Wait until it has finished.');
  if (watching) throw new Error('CS2 is still busy with the previous request. Wait a moment.');
  if (!cs2Ownership.canClaim('scenarioRecord')) throw new Error('CS2 is still busy with the previous request. Wait a moment.');
  cs2Ownership.claim('scenarioRecord');
  let handedOff = false;
  try {
  if (!env.csgoDir) throw new Error('CS2 installation not found. Set it in Settings.');
  if (!/^[a-z0-9_]+$/i.test(map || '')) throw new Error('Pick a map.');
  const missing = hlae.missingFiles(hlaeDir());
  if (missing.length)
    throw new Error(
      `HLAE_MISSING: Recording in CS2 needs HLAE, which is not installed or incomplete in ${hlaeDir()} (missing: ${missing.join(', ')}). Install it from Settings → Recording (Install recording components).`
    );
  const g = gsiServer();
  try {
    await g.start();
  } catch (e) {
    log('recorder: game state server', e.message);
  }
  let gsiNew = false;
  try {
    gsiNew = g.install(env.csgoDir);
  } catch (e) {
    log('recorder: could not install the game state config', e.message);
  }
  const drill = 'record';
  const run = {
    plan: { drill, map },
    cancelled: false,
    discard: false,
    rec: { bots: [], me: null },
    status: { drill, map, phase: 'starting', gsiNew }
  };
  training = run;
  syncFinishKey();
  run.update = st => {
    run.status = { ...run.status, ...st, drill, map, list: run.rec.bots.map(b => ({ crouch: b.crouch, weapon: b.weapon })) };
    send('training:update', run.status);
  };
  run.update({});
  const bindsFile = trainingDir('binds.json');
  (async () => {
    let session;
    try {
      session = await sessions.session();
      const res = await runRecorder(run.plan, {
        session,
        gsi: g,
        log,
        status: run.update,
        cancelled: () => run.cancelled,
        rec: run.rec,
        loadMap: (m, cmd) => loadMap(session, m, cmd, () => run.cancelled),
        aim: (eye, pitch, yaw) => aimPoint(meshOf(map), eye, pitch, yaw),
        binds: {
          pending: () => {
            try {
              return JSON.parse(fs.readFileSync(bindsFile, 'utf8'));
            } catch {
              return null;
            }
          },
          save: b => (b ? fs.writeFileSync(bindsFile, JSON.stringify(b)) : fs.rm(bindsFile, { force: true }, () => {}))
        }
      });
      sessions.viewer.map = null;
      sessions.viewer.demo = null;
      syncFinishKey();
      if (!res || run.discard) return run.update({ phase: 'cancelled' });
      if (!res.bots.length) return run.update({ phase: 'recorded', scenario: null });
      const draft = {
        map,
        name: `Recorded ${new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`,
        me: res.me,
        bots: res.bots,
        smokes: [],
        options: { reps: 10, seconds: 45 }
      };
      let scenario = draft,
        saved = false;
      if (res.me) {
        try {
          scenario = scenarios().save(draft);
          saved = true;
        } catch (e) {
          log('recorder: not saved', e.message);
        }
      }
      log(`recorder: ${res.bots.length} bots on ${map}${res.me ? '' : ', no start spot'}${saved ? ', saved' : ''}`);
      run.update({ phase: 'recorded', scenario, saved });
    } catch (e) {
      log('recorder: failed', e.message);
      run.update({ phase: 'error', error: e.message });
    } finally {
      // runRecorder restores the binds first; save the scenario before closing its CS2 session.
      if (session) {
        try {
          await sessions.stop({ timeoutMs: 1000 });
        } catch (e) {
          log('recorder: closing CS2 failed', e.message);
        }
      }
      training = null;
      syncFinishKey();
      cs2Ownership.release('scenarioRecord');
      // The terminal update was already sent above. Replaying it would reopen the editor.
    }
  })();
  handedOff = true;
  return true;
  } catch (error) {
    if (!handedOff) cs2Ownership.release('scenarioRecord');
    throw error;
  }
}

// Moves the session's demo out of csgo/, reads it and adds the result to the history.
async function finishTraining(plan, res) {
  // GOTV's demo, else the client one; CS2 writes the end of a demo after it stops recording
  const files = [res.demo, res.demoPov].filter(Boolean).map(f => path.join(env.csgoDir, f));
  let size = -1;
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 500));
    const now = files.map(f => (fs.existsSync(f) ? fs.statSync(f).size : -1)).join('|');
    if (now !== files.map(() => -1).join('|') && now === size) break;
    size = now;
  }
  const src = files.find(f => fs.existsSync(f) && fs.statSync(f).size > 0);
  if (!src) throw new Error(`CS2 did not save the training demo (${res.demo}). Nothing to read.`);
  log(`training: reading ${path.basename(src)}`);
  const id = Date.now().toString(36);
  const file = trainingDir('demos', `${id}.dem`);
  await fs.promises.copyFile(src, file);
  for (const f of files) fs.rm(f, { force: true }, () => {});
  const geoDir = path.join(app.getPath('userData'), 'geometry');
  const data = await new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'lib', 'parseWorker.js'), {
      workerData: {
        mode: 'drill',
        file,
        me: mySteamId(),
        geometryDir: fs.existsSync(geoDir) ? geoDir : null,
        parts: plan.parts.length
          ? res.parts.map((p, i) => ({
              drill: p.drill,
              from: p.from,
              to: p.to,
              reps: plan.parts[i].reps.map(r => ({ me: r.me, bots: r.bots }))
            }))
          : null
      }
    });
    w.once('message', msg => {
      w.terminate();
      msg.ok ? resolve(msg.data) : reject(new Error(`Could not read the training demo: ${msg.error}`));
    });
    w.once('error', reject);
  });
  const strip = ({ engagements, deathList, ...m }) => m;
  const parts = (data.segments || []).map((m, i) => ({ ...res.parts[i], score: scoreOf(m.drill, m), metrics: strip(m) }));
  log(`training: ${data.repsFound} reps found in the demo`);
  const mapScore = res.runs.at(-1)?.score ?? (res.highscore ? Number(res.highscore.last_score) || null : null);
  const entry = {
    id,
    drill: plan.drill,
    map: plan.map,
    date: res.started,
    scenario: plan.scenario ? { id: plan.scenario.id, name: plan.scenario.name } : undefined,
    reps: res.reps?.length ? res.reps : undefined,
    seconds: data.seconds,
    source: plan.source,
    options: plan.options,
    score: scoreOf(plan.drill, data.total),
    metrics: strip(data.total),
    parts,
    runs: res.runs,
    mapScore,
    highscore: res.highscore?.scores?.slice(0, 10) || null,
    measured: data.measured
  };
  fs.writeFileSync(
    trainingDir('sessions', `${id}.json`),
    JSON.stringify({ ...entry, engagements: data.total.engagements, deaths: data.total.deathList })
  );
  const list = [...trainingHistory(), entry];
  saveHistory(list);
  // old demos go, their results stay
  const demos = fs
    .readdirSync(trainingDir('demos'))
    .filter(f => f.endsWith('.dem'))
    .sort();
  for (const f of demos.slice(0, Math.max(0, demos.length - TRAINING_DEMOS_KEPT)))
    fs.rm(trainingDir('demos', f), { force: true }, () => {});
  log(`training: ${plan.drill} on ${plan.map} done, score ${entry.score}`);
  return entry;
}

// ---------- IPC ----------

function handle(name, fn) {
  ipcMain.handle(name, async (_e, ...args) => {
    const tracking = typeof perf !== 'undefined' && perf.enabled;
    const started = tracking ? performance.now() : 0;
    try {
      const value = await fn(...args);
      if (tracking) perf.ipc(name, performance.now() - started, true);
      return { ok: true, value };
    } catch (err) {
      if (tracking) perf.ipc(name, performance.now() - started, false);
      return { ok: false, error: trMain(err.message || String(err)) };
    }
  });
}

// F3, from CS2 (no switching to DemoLab): finishes what runs there. A training session ends like its
// Finish / Stop button, a scenario recording like "Finish and edit", the lineup practice closes its CS2.
// A Windows hotkey, held only while one of them runs (F3 stays free for everything else meanwhile).
const FINISH_KEY = 'F3';
async function finishNow() {
  if (training?.rec) {
    training.discard = false;
    training.cancelled = true;
    log('F3: recording finished');
  } else if (training) {
    training.cancelled = true;
    log('F3: training finished');
  } else if (sessions.viewer.map && sessions.isActive() && !watching) {
    log('F3: practice closed');
    try {
      await sessions.stop();
    } catch (e) {
      log('F3: closing CS2 failed', e.message);
    }
  }
}
function syncFinishKey() {
  const want = !!training || !!(sessions.viewer.map && sessions.isActive());
  const has = globalShortcut.isRegistered(FINISH_KEY);
  if (want && !has && !globalShortcut.register(FINISH_KEY, finishNow)) log(`F3: could not take ${FINISH_KEY} (another app holds it)`);
  else if (!want && has) globalShortcut.unregister(FINISH_KEY);
}

function registerIpc() {
  // The taskbar icon: the logo in the theme's colors, drawn by the renderer (windowIcon in app.js).
  handle('window:icon', async png => {
    const img = nativeImage.createFromDataURL(png);
    if (img.isEmpty()) return;
    auto.icon = img;
    if (win && !win.isDestroyed()) win.setIcon(img);
  });
  handle('env:get', async () => {
    await encoderReady;
    const recordingHelper = resolveRecordingHelperInfo({
      settings: s(),
      resourcesPath: process.resourcesPath,
      repoRoot: path.join(__dirname, '..'),
      env,
      platform: process.platform
    });
    const encoderOverride = ffmpeg.overrideWarning({
      settings: s(),
      env: process.env,
      userData: app.getPath('userData'),
      platform: process.platform
    });
    const hlaeOverride = hlaeOverrideWarning({ settings: s(), env: process.env, userData: app.getPath('userData') });
    return {
      ...env,
      ffmpeg: ffmpegFound,
      encoder: ffmpeg.encoder,
      outputDir: outputDir(),
      mySteamId: mySteamId(),
      cs2Running: isCs2Running(),
      hlae: { dir: hlaeDir(), installed: hlae.isInstalled(hlaeDir()), version: hlae.hlaeVersion(hlaeDir()) },
      assetPins: pinsSummary(loadManifest()),
      assetOverrideWarning: [hlaeOverride, encoderOverride].filter(Boolean).join(' '),
      assets: assetsBridge?.getCachedStatus() || null,
      recordingHelper: recordingHelper.helper
        ? {
            available: true,
            source: recordingHelper.helper.source,
            nodePath: recordingHelper.helper.nodePath,
            parserDir: recordingHelper.helper.parserDir
          }
        : { available: false, error: recordingHelper.error },
      capabilities: currentCapabilities()
    };
  });

  handle('i18n:get', () => ({
    catalog: localeCatalog,
    systemLocale: systemLocale(),
    forcedLanguage: ['en', 'hu'].includes(process.env.DEMOLAB_LANG) ? process.env.DEMOLAB_LANG : ''
  }));
  handle('settings:get', () => s());
  handle('settings:set', patch => {
    const old = s();
    const next = settings.update(patch);
    if (patch.language !== undefined) syncMainLanguage();
    // Legacy path overrides are ignored for managed resolution; refresh env/status warnings only.
    if (patch.ffmpegPath !== undefined || patch.hlae?.path !== undefined) {
      assetsBridge?.refreshStatusCache().catch(e => log('assets refresh:', e.message));
      refreshEnv();
    }
    if (patch.cs2Dir !== undefined) refreshEnv();
    if (patch.encoder !== undefined && patch.encoder !== old.encoder) encoderReady = ffmpeg.pickEncoder(next.encoder);
    if (patch.lowEnd !== undefined) parserThreads(next.lowEnd);
    if (patch.demoFolders !== undefined || patch.cs2Dir !== undefined) watchDemoFolders();
    return next;
  });

  handle('dialog:folder', async title => {
    const r = await dialog.showOpenDialog(win, { title: trMain(title), properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('dialog:file', async (title, filters) => {
    const r = await dialog.showOpenDialog(win, { title: trMain(title), properties: ['openFile'], filters });
    return r.canceled ? null : r.filePaths[0];
  });

  handle('demos:list', () => {
    const me = mySteamId();
    const list = scanDemos().map(d => {
      const data = store.readCore(d.id);
      let summary = null;
      if (data) {
        // Only use an already-built pool: building every demo's candidate pool synchronously here
        // blocks the first paint/startup. The renderer's background analyze pass fills summaries
        // one demo at a time right after the list appears.
        const pool = candidatePoolCached(d.id, data);
        if (pool) {
          const a = analysisFromPool(d.path, data, pool, me);
          summary = {
            map: data.map,
            highlights: a.playerFound ? a.highlights.length : null,
            best: a.highlights?.reduce((m, h) => Math.max(m, h.score), 0) ?? 0,
            score: a.score || null,
            stats: a.stats || null
          };
        }
      }
      const failure = store.failure(d.id);
      return { ...d, summary, failure: failure && { map: failure.map } };
    });
    emitParserHealth();
    return list;
  });
  handle('parserHealth:get', () => parserHealthState());

  // Team-wide candidate queue across parsed demos. Each match uses its saved stack, falling back to
  // the requested/default single player when no explicit stack has been chosen. Copied demos count
  // once. Match metadata is returned even when the current stack has zero candidates so the picker
  // remains reachable.
  handle('highlights:queue', async steamid => {
    const items = [];
    const matches = [];
    const seen = new Set();
    const defaultPlayer = steamid || mySteamId();
    let parsed = 0;
    for (const d of scanDemos()) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      const data = store.readCore(d.id);
      if (!data) continue;
      parsed++;
      const pool = await candidatePoolOf(d.path, data);
      const participants = participantsOf(data);
      const savedStack = matchStacks ? matchStacks.get(d.id, participants) : [];
      const stack = effectiveStack(savedStack, participants, defaultPlayer);
      const ranked = rankForStack(pool, stack.players);
      const demo = {
        id: d.id,
        path: d.path,
        name: d.name,
        customName: d.customName,
        date: d.date,
        mode: gameMode(data),
        rounds: Array.isArray(data.rounds) ? data.rounds.length : null
      };
      for (const candidate of ranked) {
        items.push({
          demo,
          map: data.map,
          score: matchScore(data, candidate.player.steamid),
          player: { steamid: candidate.player.steamid, name: candidate.player.name, person: candidate.player.person },
          highlight: toHighlightView(candidate, { tickrate: data.tickrate || 64, clipTiming: ClipTiming.normalize(s().clipTiming) })
        });
      }
      const scorePlayer = stack.players[0] || defaultPlayer;
      matches.push({
        id: d.id,
        demo,
        map: data.map,
        score: matchScore(data, scorePlayer),
        count: ranked.length,
        participants,
        savedStack,
        effectiveStack: stack.players,
        stackSource: stack.source
      });
    }
    return { items, matches, parsed, total: seen.size };
  });

  // Save (or clear) the friend's explicit stack selection for one match. Validated against the
  // parsed demo's participants; clearing falls back to the single-player default on the next query.
  handle('stacks:set', (demoId, players) => {
    const d = scanDemos().find(x => x.id === demoId);
    if (!d) throw new Error('This match is no longer in your demo folders.');
    const data = store.readCore(d.id);
    if (!data) throw new Error('This match is not parsed yet.');
    const participants = participantsOf(data);
    const saved = matchStacks.set(d.id, players, participants);
    return { demoId: d.id, savedStack: saved };
  });

  // The overview dashboard: a player's summary (me unless another SteamID is given) for every parsed demo
  // they played in (each demo once, even if copied). Demos that aren't parsed yet are skipped; the renderer
  // asks again as the background parsing goes on. Positions are only needed for my Maps page.
  handle('profile:get', steamid => {
    const self = mySteamId();
    const me = steamid || self;
    const mine = me === self;
    const matches = [];
    const seen = new Set();
    const noRounds = [];
    let aimMissing = 0;
    for (const d of scanDemos()) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      const sum = me ? summaryOf(d.id, me) : null;
      if (!sum) continue;
      const positions = mine ? positionsOf(d.id, me) : null;
      if (positions === undefined && !roundsFailed.has(d.id)) noRounds.push(d.path);
      const aim = aimSummaryOf(d.id, me);
      if (aim === undefined) aimMissing++;
      const deaths = deathsOf(d.id, me);
      if (deaths === undefined && !roundsFailed.has(d.id) && !noRounds.includes(d.path)) noRounds.push(d.path);
      if ((needsMoves(d.id) || needsMeta(d.id)) && !noRounds.includes(d.path)) noRounds.push(d.path);
      matches.push({
        id: d.id,
        path: d.path,
        date: d.date,
        customName: d.customName,
        ...sum,
        positions: positions || null,
        aim: aim || null,
        review: deathCounts(deaths),
        meta: metaOf(d.id, me)
      });
    }
    fillRounds(noRounds);
    return {
      steamid: me,
      mine,
      name: matches[0]?.name || (mine && env.steamUser?.name) || '',
      matches,
      aimMissing,
      aimBatch: aimBatchStatus(),
      positionsPending: noRounds.length
    };
  });
  // Everyone in my parsed demos, for the player search: names they used, how many matches, and how many
  // of those were with me or against me.
  // A player's inventory (me unless another SteamID is given) with prices from the chosen source.
  handle('inventory:get', (steamid, refresh) =>
    inventory.get(steamid || mySteamId(), {
      source: s().inventory.source,
      stickerShare: s().inventory.stickerShare,
      refresh: !!refresh,
      storageAccount: steamClient.status()
    })
  );
  handle('storage:status', () => ({ ...steamClient.status(), cs2Running: isCs2Running() }));
  handle('storage:login', credentials => {
    requireCapability('steamStorage', 'Reading Steam storage units is only supported on Windows.');
    return steamClient.login(credentials);
  });
  handle('storage:guard', code => steamClient.guardCode(code));
  handle('storage:cancel', () => steamClient.cancel());
  handle('storage:logout', () => steamClient.logout());
  handle('storage:read', async () => {
    requireCapability('steamStorage', 'Reading Steam storage units is only supported on Windows.');
    const { steamid, t, units } = await steamClient.readStorage();
    return { steamid, t, units: units.map(({ id, name, count }) => ({ id, name, count })) };
  });
  handle('inventory:market', name => inventory.market(name));
  handle('inventory:defaults', () => ({ currency: localCurrency(app.getLocaleCountryCode()) }));
  handle('investments:get', () => investments.get({ source: s().inventory.source }));
  handle('investments:add', entry => investments.add(entry, { source: s().inventory.source }));
  handle('investments:update', (id, patch) => investments.update(id, patch, { source: s().inventory.source }));
  handle('investments:remove', id => investments.remove(id));
  handle('investments:search', q => investments.search(q, { source: s().inventory.source }));
  handle('investments:importMarket', async ({ full = false } = {}) => {
    if (marketImportRunning) throw new Error('A market import is already running.');
    marketImportRunning = true;
    try {
      const r = await community.marketHistory({
        stopBefore: full ? 0 : investments.marketSyncedAt,
        onProgress: p => send('investments:importProgress', p)
      });
      const counts = await investments.importMarket(r.entries, { source: s().inventory.source }, { complete: r.complete });
      communityState = 'ok';
      log(
        `market import: read=${r.entries.length}, added=${counts.added}, sold=${counts.sold}, unmatched=${counts.unmatched}, skipped=${counts.skipped}`
      );
      return { ...counts, read: r.entries.length, complete: r.complete, note: r.note };
    } catch (err) {
      if (err.signedOut) communityState = 'signedOut';
      throw err;
    } finally {
      marketImportRunning = false;
    }
  });
  // CS2 in-game store (Major capsules, passes…): read the Steam purchase history, hand the receipts back
  // for review, and save only what the review sends.
  handle('investments:storePreview', async () => {
    if (marketImportRunning) throw new Error('An import is already running.');
    marketImportRunning = true;
    try {
      const r = await community.storeHistory({ onProgress: p => send('investments:importProgress', { ...p, store: true }) });
      const preview = await investments.previewStore(r.receipts, { source: s().inventory.source });
      log(
        `store import: rows=${r.rows}, receipts=${r.receipts.length}, new=${preview.receipts.length}, refunded=${r.skipped.refunded}, unidentified=${r.skipped.unidentified}, complete=${r.complete}`
      );
      return { ...preview, read: r.receipts.length, rows: r.rows, skipped: r.skipped, complete: r.complete, note: r.note };
    } finally {
      marketImportRunning = false;
    }
  });
  handle('investments:storeImport', async selection => {
    const counts = await investments.importStore(selection);
    log(`store import: added=${counts.added}, receipts=${counts.receipts}, skipped=${counts.skipped}`);
    return counts;
  });
  handle('investments:storeReceipt', url => {
    if (typeof url === 'string' && url.startsWith('https://help.steampowered.com/')) shell.openExternal(url);
    return true;
  });

  handle('investments:captureSite', async key => {
    const result = await captureSite(key, { dir: path.join(app.getPath('userData'), 'site-captures'), log });
    if (result.file) shell.showItemInFolder(result.file);
    return result;
  });
  handle('avatars:get', ids => avatars.get(Array.isArray(ids) ? ids : []));
  handle('players:list', () => {
    const self = mySteamId();
    const by = new Map();
    const seen = new Set();
    let demos = 0;
    for (const d of scanDemos()) {
      // newest first, so the first name seen is the latest one
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      const core = store.readCore(d.id);
      if (!core) continue;
      demos++;
      const myTeam = {}; // round -> my team letter
      for (const r of core.rounds) if (r.roster[self]) myTeam[r.num] = r.roster[self].team;
      for (const p of core.players) {
        const x =
          by.get(p.steamid) ||
          by
            .set(p.steamid, { steamid: p.steamid, name: p.name, names: [], matches: 0, with: 0, against: 0, last: d.date, maps: {} })
            .get(p.steamid);
        if (p.name && !x.names.includes(p.name)) x.names.push(p.name);
        x.matches++;
        x.maps[core.map] = (x.maps[core.map] || 0) + 1;
        const r = core.rounds.find(r => r.roster[p.steamid] && myTeam[r.num]);
        if (r && p.steamid !== self) x[r.roster[p.steamid].team === myTeam[r.num] ? 'with' : 'against']++;
      }
    }
    return { self, players: [...by.values()], demos };
  });
  handle('auto:status', () => autoStatus());
  // Compare page: everyone's numbers in every parsed demo (lobbyOf), for "better than N % of your lobbies".
  handle('lobby:get', () => {
    const matches = [];
    const seen = new Set();
    let pending = 0;
    for (const d of scanDemos()) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      const v = lobbyOf(d.id);
      if (v === undefined) {
        if (!store.failure(d.id)) pending++;
        continue;
      }
      if (v) matches.push({ id: d.id, date: d.date, ...v });
    }
    return { matches, pending };
  });
  // Compare page benchmarks: the reference estimates per rank (src/data/benchmarks.json) and the HLTV
  // stats saved by the last "Update from HLTV".
  handle('bench:get', () => ({
    ref: JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'benchmarks.json'), 'utf8')),
    hltv: hltv.get(),
    hltvRunning: !!hltv.running
  }));
  handle('replay3d:status', map => replay3d.status(map));
  handle('replay3d:open', opts => {
    requireCapability('replay3d', 'The 3D replay is only supported on Windows and Linux.');
    return replay3d.open(opts);
  });
  handle('replay3d:build', () => {
    requireCapability('replay3d', 'The 3D replay is only supported on Windows and Linux.');
    return replay3d.build(line => send('replay3d:progress', line));
  });
  handle('hltv:refresh', () => hltv.refresh({ log: (...a) => log(...a), onProgress: p => send('hltv:progress', p) }));

  handle('aim:batch', (action, steamid) => {
    if (action === 'start' && !aimBatch) runAimBatch(steamid).catch(e => log('aim batch failed', e.message));
    if (action === 'cancel' && aimBatch) aimBatch.cancelled = true;
    if (action === 'resume' && aimBatch) aimBatch.cancelled = false;
    return aimBatchStatus();
  });

  // Local-corpus baseline and player comparison cards (Matches stats view + Compare page). Reads
  // cached aim facts only; never parses demos or triggers the expensive tick pass.
  handle('baseline:get', () => {
    const baseline = baselineSync();
    return { summary: baselineSummary(baseline) };
  });
  handle('baseline:compare', (steamid, opts = {}) => {
    const baseline = baselineSync();
    const wanted = String(steamid || '');
    const demoFilter = opts && typeof opts.demoId === 'string' ? opts.demoId : null;
    const demoIds = opts && Array.isArray(opts.demoIds) ? new Set(opts.demoIds.map(String)) : null;
    const samples = [];
    const seen = new Set();
    let playerDemos = 0;
    let aimMissing = 0;
    for (const d of scanDemos()) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      if (demoFilter && d.id !== demoFilter) continue;
      if (demoIds && !demoIds.has(d.id)) continue;
      const core = store.readCore(d.id);
      if (!core) continue;
      const inDemo =
        core.players?.some(p => p.steamid === wanted) ||
        core.rounds?.some(r => r.roster && Object.prototype.hasOwnProperty.call(r.roster, wanted));
      if (!inDemo) continue;
      playerDemos++;
      const aim = aimFactsOf(d.id);
      if (!aim) {
        aimMissing++;
        continue;
      }
      const sample = playerAimSamples(aim, core, wanted);
      sample.demoId = d.id;
      sample.date = d.date;
      sample.customName = d.customName;
      sample.map = core.map;
      samples.push(sample);
    }
    const name =
      samples[0]?.name ||
      coreNameOf(wanted) ||
      wanted;
    const comparison = comparePlayerToBaseline({ baseline, samples, steamid: wanted, name });
    return {
      steamid: wanted,
      name,
      playerDemos,
      aimMissing,
      baseline: baselineSummary(baseline),
      comparison
    };
  });
  handle('baseline:match', async file => {
    const { core } = await demoData(file);
    const id = store.idOf(file);
    const baseline = baselineSync();
    const aim = aimFactsOf(id);
    if (!aim) {
      return {
        available: false,
        reason: 'no_aim',
        visibility: null,
        baseline: baselineSummary(baseline),
        players: []
      };
    }
    if (aim.los !== true) {
      return {
        available: false,
        reason: 'radar_fallback',
        visibility: 'radar',
        baseline: baselineSummary(baseline),
        players: []
      };
    }
    const players = (core.players || []).map(p => {
      const sample = playerAimSamples(aim, core, p.steamid);
      sample.demoId = id;
      sample.map = core.map;
      return {
        steamid: p.steamid,
        name: p.name,
        comparison: comparePlayerToBaseline({ baseline, samples: [sample], steamid: p.steamid, name: p.name })
      };
    });
    return {
      available: true,
      reason: null,
      visibility: 'geometry',
      baseline: baselineSummary(baseline),
      players
    };
  });

  // Death review of every parsed demo a player played (me unless a SteamID is given), newest first, for the
  // overview's drill-down. Demos without the round facts yet are counted in pending.
  handle('deaths:all', steamid => {
    const me = steamid || mySteamId();
    const matches = [];
    const seen = new Set();
    let pending = 0;
    for (const d of scanDemos()) {
      if (seen.has(d.id) || !me) continue;
      seen.add(d.id);
      const sum = summaryOf(d.id, me);
      if (!sum) continue;
      const v = deathsOf(d.id, me);
      if (v === undefined) {
        pending++;
        continue;
      }
      if (v)
        matches.push({
          id: d.id,
          path: d.path,
          date: d.date,
          customName: d.customName,
          map: sum.map,
          mode: sum.mode,
          result: sum.result,
          score: sum.score,
          ...v
        });
    }
    return { steamid: me, matches, pending };
  });

  // Aim page: a player's weapon numbers in every parsed demo they played (me unless a SteamID is given).
  handle('weapons:all', steamid => {
    const me = steamid || mySteamId();
    const matches = [];
    const seen = new Set();
    let pending = 0;
    for (const d of scanDemos()) {
      if (seen.has(d.id) || !me) continue;
      seen.add(d.id);
      const v = weaponTotalsOf(d.id, me);
      if (v === undefined) {
        if (!store.failure(d.id)) pending++;
        continue;
      }
      if (v) matches.push({ id: d.id, date: d.date, customName: d.customName, mode: summaryOf(d.id, me)?.mode || null, ...v });
    }
    return { steamid: me, matches, pending };
  });

  // Heatmap points of every parsed demo on one map, for me (who = steamid) or for everyone (who = 'all').
  handle('map:heat', (map, who) => {
    const steamid = who === 'all' ? null : who || mySteamId();
    const points = [];
    const seen = new Set();
    let matches = 0;
    for (const d of scanDemos()) {
      if (seen.has(d.id) || store.readCore(d.id)?.map !== map) continue;
      seen.add(d.id);
      const pts = heatOf(d.id, steamid);
      if (!pts?.length) continue;
      matches++;
      for (const p of pts) points.push(p);
    }
    return { map, matches, points };
  });

  handle('demo:analyze', async (file, steamid) => analysis(file, await parseDemo(file), steamid || mySteamId()));
  handle('demo:stats', async file => {
    const { core, events } = await demoData(file);
    return buildMatchStats(core, events, mySteamId(), { sides: true });
  });
  // Weapons tab: every hit, kill and shot as rows the renderer filters and adds up.
  handle('demo:weapons', async file => {
    const { core, events } = await demoData(file);
    return buildWeapons(core, events);
  });
  // Heatmap points for a player in this demo, or in every already-analyzed demo of the same map
  // (scope 'map'; demos not parsed yet are skipped rather than parsed now).
  handle('demo:heat', async (file, steamid, scope) => {
    const core = await parseDemo(file);
    const ids = new Set([store.idOf(file)]);
    if (scope === 'map') for (const d of scanDemos()) if (store.readCore(d.id)?.map === core.map) ids.add(d.id);
    const points = [];
    let matches = 0;
    for (const id of ids) {
      const pts = heatOf(id, steamid);
      if (!pts) continue;
      if (pts.length) matches++;
      for (const p of pts) points.push(p);
    }
    return { map: core.map, matches, points };
  });
  // Everything the 2D replay needs: sampled positions, grenade paths, shots and bomb events from the
  // track file, plus kills, damage, flashes and grenade effects from the stored events.
  handle('demo:replay', async file => replayPayload(file));
  // Integrity tab: per player, how unusual their aim and game sense look, and the moments behind it.
  handle('demo:integrity', async file => {
    const { core, facts, aim } = await demoIntegrity(file);
    return scoreIntegrity(facts, core, mySteamId(), aim);
  });
  // The same, only when this match was already checked (the scoreboard's warnings): never starts the check.
  handle('demo:integrityCached', async file => {
    const core = readCache(file);
    if (!core) return null;
    const id = store.idOf(file);
    const facts = store.readExtra(store.integrityFile(id), INTEGRITY_VERSION);
    if (!facts) return null;
    return scoreIntegrity(facts, core, mySteamId(), store.readExtra(store.aimFile(id), AIM_VERSION));
  });
  // Aim tab: counter-strafing, accuracy, crosshair placement and time to damage (same pass as Integrity).
  handle('demo:aim', async file => {
    const { core, aim } = await demoIntegrity(file);
    return summarizeAim(aim, core, mySteamId());
  });
  // Deaths tab: one player's deaths in this match with what went wrong (point-of-view player by default: me).
  handle('demo:deaths', async (file, steamid) => {
    await demoRounds(file);
    const id = store.idOf(file);
    const v = deathsOf(id, steamid || mySteamId());
    if (v === undefined) throw new Error('The positions at each kill could not be read from this demo.');
    return v;
  });
  // Round strip and Economy tab. Without the money facts (unreadable) the rounds still come back, without buys.
  handle('demo:rounds', async (file, steamid) => {
    const { core, events } = await demoData(file);
    let facts = null;
    try {
      facts = await demoRounds(file);
    } catch (e) {
      log('rounds:', e.message);
    }
    return buildRounds(core, events, facts, steamid || mySteamId());
  });
  handle('art:list', () => themeArt.list());
  handle('art:shot', (name, thumb) => themeArt.shot(name, thumb));
  handle('art:team', code => themeArt.team(code));
  handle('art:teamSvg', code => themeArt.teamSvg(code));
  handle('art:weapon', code => themeArt.weapon(code));
  handle('art:mapIcon', map => themeArt.mapIcon(map));
  handle('art:killIcon', name => themeArt.killIcon(name));
  handle('radar:maps', () => JSON.parse(fs.readFileSync(path.join(__dirname, 'renderer', 'radar', 'maps.json'), 'utf8')));
  handle('demo:rename', (file, name) => {
    const id = store.idOf(file);
    store.setName(id, name);
    emitParserHealth();
    return store.name(id);
  });

  // Explicit recording-asset management: DemoLab resolves the vetted manifest targets and the
  // FragLight sidecar performs local checks / verified updates into the managed app-data folders.
  handle('assets:status', () => assetsBridge.status());
  handle('assets:check', params => assetsBridge.check(normalizeAssetInput(params)));
  handle('assets:update', params => assetsBridge.update(normalizeAssetInput(params, { allowForce: true })));
  // Legacy HLAE channels stay; the bridge delegates to the pinned sidecar asset path only (no
  // bundled archive fallback).
  handle('hlae:check', () => {
    requireCapability('hlae', 'HLAE is only supported on Windows.');
    return assetsBridge.hlaeCheck();
  });
  handle('hlae:update', () => {
    requireCapability('hlae', 'HLAE is only supported on Windows.');
    return assetsBridge.hlaeUpdate();
  });

  handle('update:state', () => updater.state());
  handle('update:check', async () => {
    requireCapability('updater', 'DemoLab updates are only supported on Windows.');
    const r = await updater.check();
    if (r.status === 'error') throw new Error(r.error);
    if (r.status === 'available' && r.installed && s().updates.auto) updater.download().catch(() => {});
    return updater.state();
  });
  handle('update:download', () => {
    requireCapability('updater', 'DemoLab updates are only supported on Windows.');
    return updater.download();
  });
  handle('update:page', () => {
    const p = updater.state().page;
    if (p?.startsWith('https://github.com/')) shell.openExternal(p);
    return true;
  });
  handle('update:install', () => {
    requireCapability('updater', 'DemoLab updates are only supported on Windows.');
    if (recorder) throw new Error('Wait until the recording is finished.');
    if (auto.running) throw new Error('DemoLab is still reading a new match. Try again in a moment.');
    updater.install({ relaunch: true });
    updating = true;
    setTimeout(() => app.quit(), 300);
    return true;
  });

  handle('downloads:list', () => ({ ...downloader.list(), community: communityState }));
  handle('downloads:check', () => checkMatches(true));
  handle('downloads:get', id => {
    downloader.enqueue(id);
    return downloader.list();
  });
  handle('community:signIn', async () => {
    const ok = await signIn(log);
    if (ok) communityState = 'ok';
    return ok;
  });
  handle('community:signInStore', () => signIn(log, { store: true }));
  handle('community:signOut', async () => {
    await signOut();
    communityState = 'signedOut';
    log('signed out of Steam Community (button)');
    return true;
  });

  handle('record:start', async (items, steamid, opts = {}) => {
    requireCapability('recording', 'Recording with HLAE is only supported on Windows.');
    if (recorder) throw new Error('A recording is already running.');
    if (training || cs2Ownership.is('training') || cs2Ownership.is('scenarioRecord'))
      throw new Error('A training session is already running.');
    if (watching) throw new Error('CS2 is still opening a demo for watching. Try again in a moment.');
    if (!cs2Ownership.canClaim('recording'))
      throw new Error('CS2 is still busy with the previous request. Wait a moment.');
    cs2Ownership.claim('recording');
    let keepOwner = false;
    try {
      // Await the Watch/Practice HLAE session stop before the sidecar launches its own; the sidecar
      // still sends closeRunningCs2 as a backstop.
      try {
        await sessions.stop({ timeoutMs: 1500 });
      } catch (e) {
        log('record: stop viewer session failed', e.message);
      }
      // Never let CS2 start while the Steam helper is pretending to be CS2.
      while (downloader.checking) await new Promise(r => setTimeout(r, 500));
      if (!env.csgoDir) throw new Error('CS2 installation not found. Set it in Settings.');
      if (!ffmpegFound) {
        const managedFfmpeg = path.join(
          app.getPath('userData'),
          'ffmpeg',
          'bin',
          process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
        );
        throw new Error(
          `FFMPEG_MISSING: FFmpeg is not installed or incomplete in ${managedFfmpeg}. Click "Install recording components" in Settings → Recording or the recording prompt to install the pinned FFmpeg build.`
        );
      }
      const missing = hlae.missingFiles(hlaeDir());
      if (missing.length) {
        let listing = '';
        try {
          listing = fs.readdirSync(hlaeDir()).length + ' entries';
        } catch (e) {
          listing = e.code;
        }
        log('HLAE check failed in', hlaeDir(), '- missing/unreadable:', missing.join(', '), '- folder:', listing);
        throw new Error(
          `HLAE_MISSING: HLAE is not installed or incomplete in ${hlaeDir()} (missing or unreadable: ${missing.join(', ')}). If it was installed before, an antivirus may have removed or locked it. Click "Install recording components" in Settings → Recording or the recording prompt to install the pinned HLAE build.`
        );
      }

      const clipTiming = ClipTiming.normalize(opts.clipTiming ?? s().clipTiming);
      log(`record: clip timing ${clipTiming.beforeSec}s before / ${clipTiming.afterSec}s after`);
      const customPresets = readCustomPresets({ dir: app.getPath('userData') });
      const cachedGeometryDir = path.join(app.getPath('userData'), 'geometry');
      const jobs = [];
      for (const it of items) {
        const preset =
          it.preset !== undefined && it.preset !== null
            ? it.preset
            : it.presetId !== undefined && it.presetId !== null
              ? it.presetId
              : it.highlight?.preset !== undefined && it.highlight?.preset !== null
                ? it.highlight.preset
                : it.highlight?.presetId;
        const data = await parseDemo(it.demoPath);
        const pool = await candidatePoolOf(it.demoPath, data);
        const raw = pool.find(c => c.id === it.candidateId);
        if (!raw) throw new Error('A queued highlight changed or is no longer available. Refresh Highlights and select it again.');
        const demoId = store.idOf(it.demoPath);
        const events = store.readEvents(demoId);
        const { job, player } = buildRecordingJob({
          item: it,
          data,
          events,
          raw,
          clipTiming,
          preset,
          demoId,
          demoDate: matchDate(it.demoPath, fs.statSync(it.demoPath)),
          customPresets,
          geometryDir: cachedGeometryDir
        });
        log(
          `record: POV target ${player.name || '?'} (${player.steamid || '?'})` +
            (player.slot ? ` slot ${player.slot}` : ' no numeric slot - name fallback')
        );
        jobs.push(job);
      }
      if (!jobs.length) throw new Error('Nothing to record.');

      const helperInfo = resolveRecordingHelperInfo({
        settings: s(),
        resourcesPath: process.resourcesPath,
        repoRoot: path.join(__dirname, '..'),
        env,
        platform: process.platform
      });
      const recordingHelper = helperInfo.helper;
      if (recordingHelper) {
        log(`record: recording helper ${recordingHelper.nodePath} (${recordingHelper.source})`);
      } else {
        log('recording helper not found; hud:"match"/keys will warn and fall back');
      }

      recorder = runRecording({
        jobs,
        settings: { ...s(), outputDir: outputDir(), hlae: { ...s().hlae, path: hlaeDir() }, targetMB: +opts.mb || 0 },
        env,
        emit: u => send('record:update', u),
        paths: {
          ffmpegPath: ffmpegFound,
          hlaeDir: hlaeDir(),
          resourcesPath: process.resourcesPath,
          presetDir: app.getPath('userData'),
          customPresets,
          node: recordingHelper ? { path: recordingHelper.nodePath, parserDir: recordingHelper.parserDir } : undefined
        }
      });
      const r = recorder;
      send('record:update', { state: 'running', total: jobs.length, step: 'Starting…', progress: 0 });
      r.done
        .then(clips => {
          const lib = library();
          clips.forEach(c => lib.add(c));
          send('record:update', {
            state: 'done',
            clips: clips.length,
            progress: 1,
            step: `Done – ${clips.length} clip${clips.length === 1 ? '' : 's'} saved`
          });
        })
        .catch(err => {
          const localizedCodes = new Set(['EFFECTS_V2_UNSUPPORTED', 'CAMERA_V2_UNSUPPORTED', 'HUD_NONE_UNSUPPORTED']);
          const message = err && localizedCodes.has(err.code) ? trMain(err.message) : err?.message || String(err);
          send(
            'record:update',
            err instanceof Cancelled ? { state: 'cancelled', step: 'Cancelled' } : { state: 'error', error: message, step: 'Failed' }
          );
        })
        .finally(() => {
          recorder = null;
          cs2Ownership.release('recording');
        });
      keepOwner = true;
      return { started: true, count: jobs.length };
    } finally {
      if (!keepOwner) cs2Ownership.release('recording');
    }
  });

  handle('record:cancel', () => {
    recorder?.cancel();
    return true;
  });

  // Declarative camera/effect preset catalog for the Highlight studio recording director. Built-ins
  // are defined in code and read-only; custom presets live in <userData>/camera-presets.json.
  handle('presets:list', () => presetCatalog.listCatalog({ dir: app.getPath('userData') }));
  handle('presets:save', preset => presetCatalog.savePreset(preset, { dir: app.getPath('userData') }));
  handle('presets:delete', id => presetCatalog.deletePreset(id, { dir: app.getPath('userData') }));

  // Local animated clip-preview look-ahead. Read-only: builds the same recording job/anchor metadata
  // the recorder would send, plus the cached replay track, and never launches CS2/HLAE or recording.
  handle('preview:plan', async ({ item, preset, clipTiming } = {}) => {
    if (!item || typeof item !== 'object') throw new Error('A queued highlight is required.');
    const demoPath = typeof item.demoPath === 'string' && item.demoPath ? item.demoPath : item.demo?.path;
    if (typeof demoPath !== 'string' || !demoPath) throw new Error('This highlight has no demo file.');
    const { core: data, events } = await demoData(demoPath);
    const pool = await candidatePoolOf(demoPath, data);
    const candidateId = item.candidateId ?? item.highlight?.candidateId ?? item.highlight?.id;
    const raw = pool.find(c => c.id === candidateId);
    if (!raw) throw new Error('A queued highlight changed or is no longer available. Refresh Highlights and select it again.');
    const demoId = store.idOf(demoPath);
    const customPresets = readCustomPresets({ dir: app.getPath('userData') });
    const presetRef =
      preset !== undefined && preset !== null
        ? preset
        : item.preset !== undefined && item.preset !== null
          ? item.preset
          : item.presetId !== undefined && item.presetId !== null
            ? item.presetId
            : item.highlight?.preset !== undefined && item.highlight?.preset !== null
              ? item.highlight.preset
              : item.highlight?.presetId;
    const resolvedPreset = resolvePreset(presetRef, { customPresets });
    const { player, highlight, recordingMetadata } = buildRecordingJob({
      item: { ...item, demoPath },
      data,
      events,
      raw,
      clipTiming: ClipTiming.normalize(clipTiming ?? s().clipTiming),
      preset: resolvedPreset,
      demoId,
      demoDate: matchDate(demoPath, fs.statSync(demoPath)),
      customPresets,
      geometryDir: path.join(app.getPath('userData'), 'geometry')
    });
    const replay = await replayPayload(demoPath);
    const mapLoad = ClipPreviewMap.loadLocalMapBlockout({
      mapName: replay.map || data.map || '',
      mapsRoot: path.join(app.getPath('userData'), 'maps3d')
    });
    const mapSource = {
      status: mapLoad.status,
      mapName: mapLoad.mapName ?? null,
      code: mapLoad.code ?? null,
      message: mapLoad.message || '',
      format: mapLoad.format ?? null,
      stats: mapLoad.stats || null
    };
    return {
      replay,
      highlight,
      player,
      recordingMetadata,
      preset: resolvedPreset,
      demoPath,
      mapSource,
      mapBlockout: mapLoad.ok ? mapLoad.blockout : null
    };
  });

  // "View demo" / "Watch in CS2": opens the demo in CS2 through HLAE, as for recording, and jumps to
  // a moment in one player's eyes.
  //   tick    where to go (default: the start of the first round); playback starts `lead` seconds before it
  //   name    player to spectate (optional, resolved through the demo player manifest)
  //   steamid SteamID64 of the player to spectate (preferred over name)
  //   pause   pause on `tick` (e.g. the moment a grenade leaves the hand)
  // CS2 stays open afterwards; the next request reuses it.
  handle('demo:watch', async (file, { tick = null, name = '', steamid = '', lead = 0, pause = false } = {}) => {
    requireCapability('recording', 'Opening CS2 through HLAE is only supported on Windows.');
    if (recorder) throw new Error('A recording is running. Wait until it has finished.');
    if (watching) throw new Error('CS2 is still opening the demo. Wait a moment.');
    if (training || cs2Ownership.is('training') || cs2Ownership.is('scenarioRecord') || cs2Ownership.is('practice'))
      throw new Error('CS2 is still busy with the previous request. Wait a moment.');
    if (!cs2Ownership.canClaim('watch')) throw new Error('CS2 is still busy with the previous request. Wait a moment.');
    if (!env.csgoDir) throw new Error('CS2 installation not found. Set it in Settings.');
    const missing = hlae.missingFiles(hlaeDir());
    if (missing.length)
      throw new Error(
        `HLAE_MISSING: Viewing demos in CS2 needs HLAE, which is not installed or incomplete in ${hlaeDir()} (missing: ${missing.join(', ')}). Install it from Settings → Recording → Install recording components.`
      );
    cs2Ownership.claim('watch');
    try {
      watching = (async () => {
        const session = await sessions.session();
        if (sessions.viewer.demo !== file) {
          session.mark();
          await session.send([`playdemo "${demoRef(env.csgoDir, file, path.join(env.csgoDir, 'demolab_watch'))}"`]);
          if (!(await session.waitFor(/Demo is version|Signon traffic "DEMO"/, 180000, () => false)))
            throw new Error('CS2 did not load the demo within 3 minutes.');
          await new Promise(r => setTimeout(r, 3000));
          sessions.viewer.demo = file;
          sessions.viewer.map = null;
          syncFinishKey();
        }
        const data = await parseDemo(file);
        if (tick == null) tick = data.rounds[0]?.startTick ?? 1;
        const round = [...(data.rounds || [])].reverse().find(r => r.startTick <= tick)?.num ?? null;
        const identity = resolvePlayerIdentity(data, { steamid, name }, round);
        const slot = normalizeSlot(identity?.slot);
        const who = safeConsoleName(identity?.name || name);
        await session.send(prepareWatchCommands({ tick, lead, slot, who, pause }));
      })();
      await watching;
    } finally {
      watching = null;
      cs2Ownership.release('watch');
    }
    return true;
  });

  // "Practice in CS2": opens the lineup's map on a private practice server in the HLAE CS2 and puts the
  // player on the throw spot, aiming the same way, with the grenade in hand. Later lineups on the same
  // map only teleport.
  handle('practice:goto', async ({ map, from, angle, type, side }) => {
    requireCapability('recording', 'Opening CS2 through HLAE is only supported on Windows.');
    if (recorder) throw new Error('A recording is running. Wait until it has finished.');
    if (watching || training) throw new Error('CS2 is still busy with the previous request. Wait a moment.');
    if (!cs2Ownership.canClaim('practice')) throw new Error('CS2 is still busy with the previous request. Wait a moment.');
    if (!env.csgoDir) throw new Error('CS2 installation not found. Set it in Settings.');
    if (!/^[a-z0-9_]+$/i.test(map || '') || !Array.isArray(from) || from.length < 3 || from.some(v => !Number.isFinite(v)))
      throw new Error('This lineup has no exact throw spot (paste the getpos_exact line in Edit).');
    const missing = hlae.missingFiles(hlaeDir());
    if (missing.length)
      throw new Error(
        `HLAE_MISSING: Practicing in CS2 needs HLAE, which is not installed or incomplete in ${hlaeDir()} (missing: ${missing.join(', ')}). Install it from Settings → Recording (Install recording components).`
      );
    cs2Ownership.claim('practice');
    try {
      watching = (async () => {
        const session = await sessions.session();
        await session.send(['mirv_script_spec_lock 0']).catch(() => {});
        if (sessions.viewer.map !== map) {
          // Casual again: the procedural training map leaves CS2 in Custom
          await session.send(preparePracticeLoadCommands());
          await loadMap(session, map);
          await session.send(preparePracticeServerCommands(side));
          await new Promise(r => setTimeout(r, 2500));
          sessions.viewer.map = map;
          sessions.viewer.demo = null;
          syncFinishKey();
        }
        await session.send(preparePracticeGotoCommands({ from, angle, type, side }));
      })();
      await watching;
    } finally {
      watching = null;
      cs2Ownership.release('practice');
    }
    return true;
  });

  // ---- Training (lib/drills.js, lib/training.js, lib/drillStats.js)
  handle('training:info', () => ({
    drills: DRILLS,
    warmup: WARMUP,
    how: SCORE_HOW,
    maps: trainingMaps(),
    history: trainingHistory(),
    workshop: Object.fromEntries(
      Object.entries(DRILLS)
        .filter(([, d]) => d.workshop)
        .map(([id, d]) => [id, !!workshopDir(d.workshop)])
    ),
    status: training?.status || null
  }));
  handle('training:preview', ({ drill, map, source }) => {
    const { list, demos } = anglesOf(map);
    const reps = buildReps(drill, list, { source });
    return { demos, reps: reps.length, mine: reps.filter(r => r.tag === 'mine').length, bots: reps.reduce((n, r) => n + r.bots.length, 0) };
  });
  handle('training:start', plan => {
    requireCapability('recording', 'Training in CS2 is only supported on Windows.');
    return startTraining(plan);
  });
  handle('training:stop', () => {
    if (training) training.cancelled = true;
    return !!training;
  });
  handle('training:session', id => {
    if (!/^[a-z0-9]+$/.test(id)) throw new Error('Unknown training session.');
    try {
      return JSON.parse(fs.readFileSync(trainingDir('sessions', `${id}.json`), 'utf8'));
    } catch {
      throw new Error("This training session's details are gone.");
    }
  });
  handle('training:delete', id => {
    saveHistory(trainingHistory().filter(e => e.id !== id));
    for (const f of [trainingDir('sessions', `${id}.json`), trainingDir('demos', `${id}.dem`)]) fs.rm(f, { force: true }, () => {});
    return true;
  });
  // Scenarios made on the 2D map (lib/scenarios.js)
  handle('scenario:list', () => ({
    items: scenarios().list(),
    meshes: fs.existsSync(path.join(app.getPath('userData'), 'geometry'))
      ? fs
          .readdirSync(path.join(app.getPath('userData'), 'geometry'))
          .filter(f => f.endsWith('.mesh'))
          .map(f => f.slice(0, -5))
      : []
  }));
  const scenarioKey = s => JSON.stringify(scenarioCodes.pack([s])[0]);
  handle('scenario:code', async ids => {
    const list = scenarios()
      .list()
      .filter(s => ids.includes(s.id))
      .slice(0, 100);
    if (!list.length) throw new Error('No scenario to share.');
    try {
      return await scenarioCodes.shortCode(list, {
        upload: file => gallery.upload(file, {}),
        cacheFile: path.join(utility.dir, 'scenario-codes.json')
      });
    } catch (e) {
      log('scenario: short code failed', e.message);
      return scenarioCodes.shareCode(list);
    }
  });
  handle('scenario:readCode', async text => {
    const keys = new Set(scenarios().list().map(scenarioKey));
    return (
      await scenarioCodes.readCodes(text, {
        fetchShort: async id => {
          const res = await net.fetch(`https://files.catbox.moe/${id}.json`, { signal: AbortSignal.timeout(20000) });
          if (!res.ok) throw new Error(`catbox.moe returned HTTP ${res.status}.`);
          const text = await res.text();
          if (text.length > 4 * 1048576) throw new Error('Scenario code is too big.');
          return JSON.parse(text);
        }
      })
    ).map(s => ({ ...s, dupe: keys.has(scenarioKey(s)) }));
  });
  handle('scenario:import', list => {
    const store = scenarios(),
      keys = new Set(store.list().map(scenarioKey));
    let n = 0;
    for (const input of (Array.isArray(list) ? list : []).slice(0, 100)) {
      const s = scenarioCodes.clean({ ...input, id: require('crypto').randomBytes(16).toString('hex'), created: Date.now() });
      const key = scenarioKey(s);
      if (keys.has(key)) continue;
      store.save(s);
      keys.add(key);
      n++;
    }
    return n;
  });
  handle('scenario:save', sc => scenarios().save(sc));
  handle('scenario:delete', id => scenarios().remove(id));
  handle('scenario:record', map => {
    requireCapability('recording', 'Recording a scenario in CS2 is only supported on Windows.');
    return startRecorder(map);
  });
  handle('scenario:recordStop', save => {
    if (training?.rec) {
      training.discard = !save;
      training.cancelled = true;
    }
    return !!training;
  });
  handle('scenario:recordRemove', i => {
    if (training?.rec) {
      training.rec.bots.splice(i, 1);
      training.update({});
    }
    return !!training;
  }); // The floor height at a point of the radar: { z, floors } (z null when neither the mesh nor the demos know).
  handle('scenario:floor', ({ map, x, y, near = null, lower = false, lowerBelow }) => {
    if (!/^[a-z0-9_]+$/i.test(map || '')) throw new Error('Unknown map.');
    return pickFloor(meshOf(map), x, y, { near, lower, lowerBelow, points: near == null ? standPoints(map) : [] });
  });
  handle('training:workshop', id => shell.openExternal(`steam://url/CommunityFilePage/${(DRILLS[id] || DRILLS.procedural).workshop}`));

  const backupImage = imageBackup(
    () => utility.list(),
    async f => {
      let file = path.join(utility.imageDir, path.basename(f)),
        temporary = null;
      try {
        if (!fs.existsSync(file)) throw new Error(`Screenshot ${f} is missing and has no backup.`);
        if (path.extname(f).toLowerCase() === '.gif') {
          temporary = path.join(require('os').tmpdir(), `demolab-picture-${require('crypto').randomUUID()}.png`);
          fs.writeFileSync(temporary, nativeImage.createFromPath(file).toPNG());
          file = temporary;
        }
        let remote;
        const fakeDir = process.env.DEMOLAB_FAKE_UPLOAD;
        if (fakeDir) {
          fs.mkdirSync(fakeDir, { recursive: true });
          const name = require('crypto').createHash('sha1').update(fs.readFileSync(file)).digest('hex') + path.extname(file);
          fs.copyFileSync(file, path.join(fakeDir, name));
          remote = `q/${name}`;
        } else remote = await quaxUpload(file);
        if (!REMOTE_IMAGE.test(remote)) throw new Error('Screenshot backup needs JPG, PNG or WebP.');
        return remote;
      } finally {
        if (temporary)
          try {
            fs.unlinkSync(temporary);
          } catch {}
      }
    }
  );
  const backupImages = async ids => {
    for (const id of ids) {
      const item = utility.list().find(x => x.id === id);
      if (!item) continue;
      for (const f of item.images || []) {
        if (REMOTE_IMAGE.test(item.remote?.[f] || '')) continue;
        try {
          const remote = await backupImage(f);
          const current = utility.list().find(x => x.id === id);
          if (current?.images?.includes(f)) utility.patch(id, { remote: { [f]: remote } });
        } catch (e) {
          log('utility: screenshot backup failed', f, e.message);
        }
      }
    }
  };
  const backgroundBackup = () => {
    void backupImages(utility.list().map(x => x.id)).catch(e => log('utility: screenshot backup failed', e.message));
  };
  const downloadImage = async id => {
    if (typeof id !== 'string' || !REMOTE_IMAGE.test(id)) return null;
    let reader;
    try {
      const res = await net.fetch(`https://qu.ax/x/${id.slice(2)}`, { signal: AbortSignal.timeout(20000) });
      if (!res.ok || Number(res.headers.get('content-length')) > 15 * 1048576) return null;
      reader = res.body.getReader();
      const chunks = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 15 * 1048576) return null;
        chunks.push(Buffer.from(value));
      }
      if (!size) return null;
      const bytes = Buffer.concat(chunks),
        ext = path.extname(id);
      if (!matchesImage(bytes, ext)) {
        log('utility: picture content mismatch', id);
        return null;
      }
      return utility.addImage({ bytes, ext });
    } catch (e) {
      log('utility: picture download failed', e.message);
      return null;
    } finally {
      if (reader) await reader.cancel().catch(() => {});
    }
  };
  handle('utility:list', () => ({
    items: utility
      .list()
      .map(x => ({ ...x, missingImages: (x.images || []).filter(f => !fs.existsSync(path.join(utility.imageDir, path.basename(f)))) })),
    imageDir: utility.imageDir
  }));
  handle('utility:save', item => {
    const saved = utility.save(item);
    backgroundBackup();
    return saved;
  });
  handle('utility:patch', (id, fields) => utility.patch(id, fields));
  handle('utility:delete', id => utility.remove(id));
  handle('utility:addImage', img => {
    const name = utility.addImage(img);
    backgroundBackup();
    return name;
  });
  handle('utility:screenshots', () => steamScreenshots(env.steamPath, mySteamId()));
  // Share codes (lib/utility.js): the code of some lineups, and the lineups in a pasted code (not saved yet;
  // dupe = already in the library).
  handle('utility:code', async ids => {
    await backupImages(ids);
    const items = utility.list();
    const list = ids.map(id => items.find(x => x.id === id)).filter(Boolean);
    if (!list.length) throw new Error('No lineup to share.');
    const missingImages = list.reduce((n, x) => n + (x.images || []).filter(f => !REMOTE_IMAGE.test(x.remote?.[f] || '')).length, 0);
    let code;
    try {
      code = await shortCode(list, { upload: file => gallery.upload(file, {}), cacheFile: path.join(utility.dir, 'codes.json') });
    } catch (e) {
      log('utility: short code failed', e.message);
      code = shareCode(list);
    }
    return { code, missingImages };
  });
  const fetchLineupFile = async id => {
    let res;
    try {
      res = await net.fetch(`https://files.catbox.moe/${id}.json`, { cache: 'no-store' });
    } catch (e) {
      throw new Error(
        `Could not reach catbox.moe, where DLU2- codes keep their lineups (${e.message}). Some internet providers block it: changing your DNS to 1.1.1.1 usually fixes that.`
      );
    }
    if (res.status === 404) throw new Error(`The lineups of DLU2-${id} are no longer on catbox.moe. Ask for the code again.`);
    if (!res.ok) throw new Error(`catbox.moe did not send the lineups of DLU2-${id} (HTTP ${res.status}). Try again later.`);
    const text = await res.text();
    try {
      if (text.length <= 4 * 1048576) return JSON.parse(text);
    } catch {}
    throw new Error(`DLU2-${id} is not a lineup code.`);
  };
  handle('utility:readCode', async text => {
    const items = utility.list();
    return (await readCodes(text, { fetchShort: fetchLineupFile })).map(x => ({ ...x, dupe: items.some(y => sameLineup(x, y)) }));
  });
  handle('utility:import', async list => {
    let n = 0;
    for (const x of (Array.isArray(list) ? list : []).slice(0, 500)) {
      if (utility.list().some(y => sameLineup(x, y))) continue;
      const { id, dupe, ...fields } = x;
      const images = [],
        remote = {};
      for (const picture of (Array.isArray(x.pictures) ? x.pictures : []).slice(0, 24)) {
        const f = await downloadImage(picture);
        if (f) {
          images.push(f);
          remote[f] = picture;
        }
      }
      if (utility.list().some(y => sameLineup(x, y))) continue;
      utility.save({ ...fields, images, remote, source: null, fav: false });
      n++;
    }
    return n;
  });

  handle('clips:list', () => library().list());
  handle('clips:exportHandoff', async (folder, opts = {}) => {
    if (typeof folder !== 'string' || !folder.trim()) throw new Error('Choose a folder for the editor handoff.');
    const wanted = Array.isArray(opts?.clipIds) ? new Set(opts.clipIds.map(String)) : null;
    const clips = library()
      .list()
      .filter(c => c && (c.kind === 'clip' || !c.kind) && (!wanted || wanted.has(String(c.id))));
    if (!clips.length) throw new Error('No recorded clips to export.');
    try {
      const result = writeEditorHandoffBundle({
        folder,
        clips,
        options: {
          generatedAt: typeof opts?.generatedAt === 'string' ? opts.generatedAt : new Date().toISOString(),
          title: typeof opts?.title === 'string' ? opts.title : undefined
        }
      });
      log(`editor handoff: ${result.clipCount} clip(s) → ${result.folder}`);
      return {
        folder: result.folder,
        files: result.files,
        fileNames: result.fileNames,
        clipCount: result.clipCount,
        totalDurationSec: result.totalDurationSec,
        durationLabel: result.durationLabel
      };
    } catch (error) {
      if (/^(No recorded clips to export\.|Choose a folder for the editor handoff\.|The editor handoff export path is not a folder\.)$/.test(error.message))
        throw error;
      log('editor handoff export failed', error.message);
      throw new Error(`Could not export the editor handoff: ${error.message}`);
    }
  });
  handle('clips:delete', async id => {
    const item = library().remove(id);
    if (item) {
      await shell.trashItem(item.file).catch(() => {});
      if (item.thumb) await shell.trashItem(item.thumb).catch(() => {});
    }
    return true;
  });
  handle('shell:reveal', file => {
    shell.showItemInFolder(file);
    return true;
  });
  handle('shell:open', file => shell.openPath(file));
  handle('shell:github', () => {
    shell.openExternal('https://github.com/k0valik/demo_lab');
    return true;
  });
  handle('shell:market', name => {
    if (typeof name !== 'string' || !name || name.length > 200) return false;
    shell.openExternal(`https://steamcommunity.com/market/listings/730/${encodeURIComponent(name)}`);
    return true;
  });
  handle('shell:steamProfile', steamid => {
    if (!/^7656\d{13}$/.test(String(steamid))) return false; // bots and unknown players have no profile
    shell.openExternal(`https://steamcommunity.com/profiles/${steamid}`);
    return true;
  });

  // "My highlights" web page (lib/gallery.js). look: { theme, stats } from the renderer (galleryLook), so
  // the page wears the app's theme and shows the Overview's numbers.
  // The pictures it shows: my Steam picture (hidden with "show my Steam profile" off) and the theme's
  // team logo or map screenshot, as files on this PC.
  const galleryFiles = look => {
    const me = mySteamId();
    const t = look?.theme || {};
    let artFile = null;
    try {
      if (t.scene === 'team' && /^\w+$/.test(t.logo || '')) artFile = themeArt.team(t.logo);
      else if (t.scene === 'map' && /^\w+$/.test(t.shot || '')) artFile = themeArt.shot(t.shot);
    } catch {}
    const show = gallery.load().showSteam !== false && /^7656\d{13}$/.test(me);
    return { avatarFile: show ? avatars.get([me])[me] || null : null, artFile };
  };
  const galleryOpts = look => {
    const me = mySteamId();
    const show = gallery.load().showSteam !== false && /^7656\d{13}$/.test(me);
    return { steamid: show ? me : undefined, look, files: galleryFiles(look) };
  };
  const galleryState = look => {
    const g = gallery.load();
    const opts = galleryOpts(look);
    return {
      name: g.name,
      showSteam: g.showSteam !== false,
      hasUserhash: !!g.userhash,
      items: g.items,
      busy: gallery.busy,
      featured: g.featured || null,
      // not ready yet (new clip, theme, Steam picture, stats or Discord copy): gallery:sync uploads what's
      // missing and the page's data and the shortener's link, which give the short link
      missing:
        gallery.picturesMissing(opts.files) ||
        g.items.some(x => !x.ctx || x.dc === undefined) ||
        !gallery.isTiny(opts) ||
        !gallery.fullLink(opts)?.startsWith(GALLERY_SHORT),
      short: gallery.isShort(opts),
      link: gallery.link(opts)
    };
  };
  // What the page tells about a clip: its kills (time in the clip, weapon, victim, headshot, wallbang…,
  // where on the map) and its round (side, score before it, both teams' buys, won or lost).
  async function clipContext(c) {
    if (c?.kind !== 'clip' || !c.demoId || !c.candidateId) return {};
    const d = scanDemos().find(x => x.id === c.demoId);
    if (!d) return {};
    const data = await parseDemo(d.path);
    const h = await candidateViewOf(d.path, data, c.candidateId);
    if (!h || Math.abs(h.duration - (c.duration || 0)) > 0.75) return {};
    let round = null,
      eco = null;
    try {
      const { core, events } = await demoData(d.path);
      let facts = null;
      try {
        facts = await demoRounds(d.path);
      } catch {}
      eco = buildRounds(core, events, facts, c.steamid);
      round = eco.rounds.find(r => r.num === h.round) || null;
    } catch (e) {
      log('gallery: round of', c.id, e.message);
    }
    const kl = share.clipKills(h, data.tickrate || 64).map(k => {
      const place = round?.kills.find(x => x.tick === k.tick)?.place;
      return {
        t: Math.round(k.t * 10) / 10,
        w: k.weapon,
        v: k.victim,
        f: [k.headshot ? 'Headshot' : null, ...(k.flags || [])].filter(Boolean),
        p: place && place !== 'Unknown' ? place : undefined
      };
    });
    let cx;
    if (round) {
      const us = round.teams[eco.myTeam],
        them = round.teams[eco.otherTeam];
      const before = { ...round.score };
      if (round.winner) before[round.winner]--;
      cx = {
        s: us.side,
        sc: [before[eco.myTeam], before[eco.otherTeam]],
        b: us.type || undefined,
        eb: them.type || undefined,
        w: round.winner ? +(round.winner === eco.myTeam) : undefined
      };
    }
    return { kl, cx };
  }
  // Uploads what the page still needs, then the page's data (the short link). Clips published before
  // kills and rounds were shown, or before Discord copies, get them here, once.
  async function gallerySync(look) {
    if (!gallery.load().items.length) return;
    const lib = library().list();
    for (const x of gallery.load().items.filter(i => !i.ctx)) {
      const extra = await clipContext(lib.find(c => c.id === x.id)).catch(e => {
        log('gallery: context', x.id, e.message);
        return {};
      });
      gallery.patch(x.id, { ...extra, ctx: true });
    }
    if (ffmpegFound && gallery.load().items.some(i => i.dc === undefined)) {
      await encoderReady;
      for (const x of gallery.load().items.filter(i => i.dc === undefined)) {
        await gallery.addDiscordCopy(x.id, lib.find(c => c.id === x.id)?.file).catch(e => log('gallery: Discord copy', x.id, e.message));
      }
    }
    const opts = galleryOpts(look);
    await gallery.syncAssets(opts.files);
    await gallery.syncShort(opts);
  }
  handle('gallery:get', look => galleryState(look));
  handle('gallery:sync', async look => {
    await gallerySync(look);
    return galleryState(look);
  });
  handle('gallery:publish', async (id, look) => {
    const c = library()
      .list()
      .find(x => x.id === id);
    if (!c) throw new Error('This clip is no longer in the library.');
    if (!ffmpegFound) throw new Error('FFMPEG_MISSING: FFmpeg is not installed or incomplete. Click "Install recording components" in Settings → Recording.');
    await encoderReady;
    try {
      const extra = await clipContext(c).catch(e => {
        log('gallery: context', id, e.message);
        return {};
      });
      await gallery.publish(c, { extra, onProgress: p => send('gallery:update', { id, ...p }) });
      send('gallery:update', { id, step: 'Making the short link…', progress: 1 });
      await gallerySync(look);
    } catch (e) {
      log('gallery: publish failed', id, e.message);
      send('gallery:update', { id, error: e.message });
      throw e;
    }
    return galleryState(look);
  });
  handle('gallery:remove', async (id, look) => {
    const r = await gallery.unpublish(id);
    return { ...galleryState(look), deleted: r.deleted };
  });
  handle('gallery:move', (id, delta, look) => {
    gallery.move(id, delta);
    return galleryState(look);
  });
  handle('gallery:feature', (id, look) => {
    gallery.feature(id);
    return galleryState(look);
  });
  handle('gallery:set', (patch, look) => {
    gallery.set(patch);
    return galleryState(look);
  });
  handle('gallery:open', url => {
    if (isPageLink(url)) shell.openExternal(url);
    return true;
  });

  // Kill times of a clip for "Export for sharing". Clips recorded before kill times were saved get them
  // from their highlight, as long as it still has the clip's length (the timing settings may have changed).
  async function clipKillsOf(c) {
    if (c.kills) return c.kills;
    if (!c.demoId || !c.candidateId) return null;
    const d = scanDemos().find(x => x.id === c.demoId);
    if (!d) return null;
    const data = await parseDemo(d.path);
    const h = await candidateViewOf(d.path, data, c.candidateId);
    if (!h || Math.abs(h.duration - (c.duration || 0)) > 0.75) return null;
    return share.clipKills(h, data.tickrate || 64).map(k => ({ t: k.t, victim: k.victim, weapon: k.weapon, headshot: k.headshot }));
  }
  handle('clips:shareInfo', async id => {
    const c = library()
      .list()
      .find(x => x.id === id);
    if (!c) throw new Error('This clip is no longer in the library.');
    return { kills: c.kind === 'clip' ? await clipKillsOf(c).catch(() => null) : null };
  });
  // opts: { format, slowmo, speed, title, subtitle, feed, music: { file, volume, gameVolume } | null }
  handle('clips:share', async (id, opts) => {
    const lib = library();
    const c = lib.list().find(x => x.id === id);
    if (!c) throw new Error('This clip is no longer in the library.');
    if (!ffmpegFound) throw new Error('FFMPEG_MISSING: FFmpeg is not installed or incomplete. Click "Install recording components" in Settings → Recording.');
    if (opts.music?.file && !fs.existsSync(opts.music.file)) throw new Error('The music file was not found.');
    const kills = c.kind === 'clip' ? await clipKillsOf(c).catch(() => null) : null;
    const lastKill = kills?.at(-1);
    const dir = path.join(outputDir(), 'Shared');
    fs.mkdirSync(dir, { recursive: true });
    const label = { vertical: 'vertical', verticalFit: 'vertical', square: 'square' }[opts.format] || 'share';
    const base = `${path.basename(c.file, '.mp4')} (${label})`.replace(/[<>:"/\\|?*]/g, '');
    let file = path.join(dir, base + '.mp4');
    for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, `${base} ${n}.mp4`);
    send('share:update', { state: 'running', progress: 0 });
    try {
      const r = await share.exportShare(c.file, file, {
        format: opts.format,
        slowmo: opts.slowmo && lastKill ? { at: lastKill.t, speed: opts.speed || 0.5 } : null,
        title: (opts.title || '').trim(),
        subtitle: (opts.subtitle || '').trim(),
        feed:
          opts.feed && kills
            ? kills.map(k => ({ t: k.t, text: `${c.player || 'You'}  [${k.weapon}]  ${k.victim}${k.headshot ? '  (HS)' : ''}` }))
            : [],
        music: opts.music?.file ? opts.music : null,
        onProgress: p => send('share:update', { state: 'running', progress: p })
      });
      const thumb = path.join(outputDir(), '.thumbs', path.basename(file, '.mp4') + '.jpg');
      fs.mkdirSync(path.dirname(thumb), { recursive: true });
      await ffmpeg.thumbnail(file, thumb, Math.min(2, r.duration / 2)).catch(() => {});
      const item = lib.add({
        ...c,
        id: `s${Date.now().toString(36)}`,
        kind: 'share',
        sourceId: c.id,
        sourceKind: c.kind,
        file,
        thumb: fs.existsSync(thumb) ? thumb : null,
        format: opts.format || 'original',
        width: r.width,
        height: r.height,
        duration: r.duration,
        createdAt: Date.now(),
        title: c.title
      });
      send('share:update', { state: 'done', progress: 1 });
      return item;
    } catch (e) {
      send('share:update', { state: 'error', error: e.message });
      throw e;
    }
  });

  // What a target size gives: bitrate, resolution and fps for each length (seconds). For a montage (ids),
  // the length is the clips together and the source size is the first clip's.
  handle('video:sizePlan', async ({ mb, seconds = [], ids, overrides = [] }) => {
    let src = { width: s().hlae.width, height: s().hlae.height, fps: s().hlae.fps };
    let montageBytes = 0;
    if (ids?.length) {
      const all = library().list();
      const clips = ids.map(id => all.find(c => c.id === id)).filter(Boolean);
      const first = clips[0] && (await ffmpeg.probe(clips[0].file).catch(() => null));
      if (first?.width) src = first;
      seconds = [clips.reduce((t, c) => t + (c.duration || 0), 0)];
      for (const c of clips) {
        try {
          montageBytes += fs.statSync(c.file).size;
        } catch {}
      }
    }
    const bestPlans = async () => {
      const width = src.width || 1920,
        height = src.height || 1080,
        fps = src.fps || 60;
      const samples = [];
      // Normalise history by its own dimensions, which may differ from today's recording settings.
      if (!ids?.length)
        await Promise.all(
          library()
            .list()
            .filter(c => c.kind === 'clip' && (!c.duration || c.duration >= 3))
            .slice(0, 8)
            .map(async c => {
              try {
                const stat = fs.statSync(c.file);
                let info;
                if (!c.width || !c.height || !c.fps || !c.duration) {
                  const key = `${c.file}|${stat.mtimeMs}`;
                  if (!sizeProbeCache.has(key))
                    sizeProbeCache.set(
                      key,
                      ffmpeg.probe(c.file).catch(() => null)
                    );
                  info = await sizeProbeCache.get(key);
                }
                const w = c.width || info?.width,
                  h = c.height || info?.height,
                  f = c.fps || info?.fps;
                const duration = c.duration || info?.duration;
                if (!(w > 0 && h > 0 && f > 0 && duration >= 3)) return;
                const bpp = ((stat.size * 8) / duration - 192000) / (w * h * f);
                if (Number.isFinite(bpp)) samples.push(bpp);
              } catch {}
            })
        );
      samples.sort((a, b) => a - b);
      const mid = Math.floor(samples.length / 2);
      const median = samples.length ? (samples[mid] + samples[Math.floor((samples.length - 1) / 2)]) / 2 : 0.12;
      const videoKbps = Math.round((Math.max(0.02, Math.min(0.4, median)) * width * height * fps) / 1000);
      return seconds.map(t => ({
        seconds: t,
        width,
        height,
        fps,
        videoKbps: ids?.length ? Math.max(0, Math.round((t > 0 ? (montageBytes * 8) / t / 1000 : 192) - 192)) : videoKbps,
        audioKbps: 192,
        bytes: ids?.length ? montageBytes : (((videoKbps + 192) * 1000) / 8) * t,
        quality: 'best',
        estimated: true
      }));
    };
    const best = await bestPlans();
    return seconds.map((t, i) => {
      const video = !ids?.length && overrides?.[i];
      const source = { width: src.width || 1920, height: src.height || 1080, fps: src.fps || 60 };
      const floor = { minHeight: s().videoSize?.minHeight, minFps: s().videoSize?.minFps };
      if (video && typeof video === 'object') return ffmpeg.clipPlan(mb, t, source, floor, video, best[i]);
      if (!mb) return { ...best[i], src: source };
      const plan = ffmpeg.sizePlan(mb, t, src, floor);
      return {
        ...ffmpeg.preferBest(
          { seconds: t, ...plan, bytes: Math.min(mb * 1048576, (((plan.videoKbps + plan.audioKbps) * 1000) / 8) * t) },
          best[i],
          mb
        ),
        src: source
      };
    });
  });

  handle('montage:make', async (ids, name, opts = {}) => {
    const lib = library();
    const all = lib.list();
    const clips = ids.map(id => all.find(c => c.id === id)).filter(Boolean);
    if (clips.length < 2) throw new Error('Pick at least 2 clips.');
    const dir = path.join(outputDir(), 'Montages');
    fs.mkdirSync(dir, { recursive: true });
    const base = (name || `Montage ${new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', 'h')}`).replace(
      /[<>:"/\\|?*]/g,
      ''
    );
    let file = path.join(dir, base + '.mp4');
    for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, `${base} (${n}).mp4`);
    send('montage:update', { state: 'running', progress: 0 });
    try {
      const { duration } = await ffmpeg.montage(
        clips.map(c => c.file),
        file,
        {
          fade: s().montage.fade,
          mb: +opts.mb || 0,
          onProgress: p => send('montage:update', { state: 'running', progress: p }),
          floor: { minHeight: s().videoSize?.minHeight, minFps: s().videoSize?.minFps }
        }
      );
      const thumb = path.join(outputDir(), '.thumbs', path.basename(file, '.mp4') + '.jpg');
      fs.mkdirSync(path.dirname(thumb), { recursive: true });
      await ffmpeg.thumbnail(file, thumb, 1).catch(() => {});
      const item = lib.add({
        id: `m${Date.now().toString(36)}`,
        kind: 'montage',
        file,
        thumb: fs.existsSync(thumb) ? thumb : null,
        title: base,
        tags: [`${clips.length} clips`],
        score: clips.reduce((a, c) => a + (c.score || 0), 0),
        map: [...new Set(clips.map(c => c.map))].join(', '),
        duration,
        createdAt: Date.now(),
        clipIds: ids
      });
      send('montage:update', { state: 'done', progress: 1 });
      return item;
    } catch (e) {
      send('montage:update', { state: 'error', error: e.message });
      throw e;
    }
  });

  registerEconomyLiveIpc({
    handle,
    service: economyLive,
    popout: economyPopout,
    updateSettings: patch => {
      settings.update({ economyLive: { ...(s().economyLive || {}), ...patch } });
    },
    log: (...parts) => log(...parts)
  });
}

// ---------- Match downloads ----------

// Two sources:
//  - Steam Community match history pages (Scrimmage, Rush, Premier, Wingman…): needs a one-time sign-in.
//  - Valve's recent-match list through the Steam client (gcWorker). Only while CS2 is closed: the
//    helper identifies itself to Steam as CS2, and two CS2 sessions would fight over the GC.
async function checkMatches(manual) {
  if (!env.cs2Dir) throw new Error('CS2 installation not found. Set it in Settings.');
  const cs2Open = isCs2Running();
  const r = await downloader.check({
    autoDownload: s().downloads.auto,
    sources: {
      community: async () => {
        try {
          const entries = await community.fetchAll();
          communityState = 'ok';
          return entries;
        } catch (e) {
          if (e.signedOut) communityState = 'signedOut';
          throw e;
        }
      },
      gc: currentCapabilities().steamGc && !cs2Open && !recorder ? () => fetchGcMatches(env) : null
    }
  });
  if (cs2Open) r.notes.push('Valve match list skipped while CS2 is open.');
  log(
    `check: ${r.matches.length} matches, ${r.newCount} new, community=${communityState}${r.notes.length ? ', notes: ' + r.notes.join(' | ') : ''}`
  );
  existingCache.clear();
  if (!manual && r.newCount) send('downloads:update', { found: r.newCount });
  return { ...r, community: communityState };
}
// Recording assets (HLAE/FFmpeg) are checked/updated only on explicit user action through the
// FragLight sidecar asset manager; DemoLab keeps the bundled pinned baseline for offline/repair.
function scheduleAutoCheck() {
  // DemoLab itself: found releases are downloaded right away, installed on "Restart to update" or on quit.
  if (currentCapabilities().updater) {
    const updateTick = async () => {
      if (!s().updates.auto) return;
      const r = await updater.check();
      if (r.status === 'error') log('update check failed:', r.error);
      if (r.status === 'available' && r.installed) await updater.download().catch(() => {});
    };
    setTimeout(updateTick, 15000);
    setInterval(updateTick, 6 * 3600 * 1000);
  }
  let last = 0;
  setInterval(() => {
    const d = s().downloads;
    if (!d.auto || downloader.checking || recorder) return;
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

app.whenReady().then(() => {
  perf.mark('main:app-ready');
  syncFinishKey();
  // Installed builds: the Start menu shortcut carries this ID, which Windows needs to show notifications.
  if (app.isPackaged) app.setAppUserModelId('com.demolab.cs2');
  settings = new Settings(app.getPath('userData'));
  parserThreads(settings.get().lowEnd);
  store = new DemoStore(app.getPath('userData'), DATA_VERSION, parserBuild());
  matchStacks = new MatchStacks(app.getPath('userData'));
  utility = new UtilityStore(app.getPath('userData'));
  hltv = new Hltv(path.join(app.getPath('userData'), 'hltv.json'));
  replay3d = new Replay3d({ root: path.join(__dirname, '..'), resources: app.isPackaged ? process.resourcesPath : null, log });
  avatars = new AvatarStore(app.getPath('userData'), {
    fetch: net.fetch,
    steamPath: () => env?.steamPath,
    onUpdate: v => send('avatars:update', v),
    log
  });
  // The inventory request carries the Steam Community sign-in (Downloads tab), so a private inventory of your own still works.
  inventory = new InventoryStore(app.getPath('userData'), {
    fetch: net.fetch,
    steamFetch: (url, o) => session.fromPartition(PARTITION).fetch(url, o),
    onImages: v => send('inventory:images', v),
    onSales: v => send('inventory:sales', v),
    log
  });
  investments = new InvestmentStore(app.getPath('userData'), { inventory, log });
  steamClient = new SteamClient(app.getPath('userData'), {
    log,
    encrypt: value => {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure storage is unavailable. DemoLab cannot save your Steam sign-in.');
      return safeStorage.encryptString(value);
    },
    decrypt: value => safeStorage.decryptString(value),
    isGameRunning: () => isCs2Running(),
    onGuard: value => send('storage:guard', value),
    onProgress: value => send('storage:progress', value)
  });
  themeArt = new ThemeArt(app.getPath('userData'), () => env?.csgoDir || null);
  // Dev aid: DEMOLAB_FAKE_UPLOAD=<folder> "uploads" the highlights page's files into that folder, not to catbox.
  const fakeDir = process.env.DEMOLAB_FAKE_UPLOAD;
  const fakeUpload = async file => {
    const name = require('crypto').randomBytes(3).toString('hex') + path.extname(file);
    fs.copyFileSync(file, path.join(fakeDir, name));
    return name;
  };
  gallery = new Gallery(app.getPath('userData'), {
    log,
    ...(fakeDir ? { upload: fakeUpload, remove: async () => {}, shorten: async u => u } : {})
  });
  updater = new Updater({
    dir: path.join(app.getPath('userData'), 'updates'),
    version: app.getVersion(),
    fetch: net.fetch,
    installed: app.isPackaged,
    log,
    onChange: v => send('update:state', v)
  });
  refreshEnv();
  ffmpegFound = resolveFfmpegPath();
  assetsBridge = createAssetBridge({
    getSettings: () => s(),
    getEnv: () => env,
    getUserData: () => app.getPath('userData'),
    getResourcesPath: () => process.resourcesPath,
    getPlatform: () => process.platform,
    repoRoot: path.join(__dirname, '..'),
    hlae,
    getHlaeDir: () => hlaeDir(),
    getFfmpegFound: () => ffmpegFound,
    refreshFfmpeg: () => {
      ffmpegFound = resolveFfmpegPath();
      encoderReady = ffmpeg.pickEncoder(s().encoder);
    },
    getRecordingActive: () => !!recorder || cs2Ownership.is('recording'),
    getCs2Running: () => isCs2Running(),
    claimUpdate: () => {
      if (!cs2Ownership.canClaim('assetUpdate') || hlae.cs2Pids().length > 0)
        throw new Error('Close CS2 before updating recording assets.');
      cs2Ownership.claim('assetUpdate');
      return () => cs2Ownership.release('assetUpdate');
    },
    log: (...parts) => log(...parts),
    emit: (channel, payload) => send(channel, payload)
  });
  encoderReady = ffmpeg.pickEncoder(settings.get().encoder);
  downloader = new MatchDownloader({
    getEnv: () => env,
    demoFolders,
    stateFile: path.join(app.getPath('userData'), 'matches.json'),
    emit: e => {
      if (e.done) {
        log('downloaded', path.basename(e.file));
        autoCandidate(e.file);
      }
      if (e.failed) log('download failed', e.failed, e.error);
      if (e.saveError) log('could not save matches.json:', e.saveError);
      send('downloads:update', e);
    },
    findExisting
  });
  watchCookies(log);
  loginCookieSummary()
    .then(c => log('startup - Steam login cookies:', c))
    .catch(() => {});
  economyPopout = createEconomyPopout({
    BrowserWindow,
    screen,
    getUserData: () => app.getPath('userData'),
    emit: (channel, payload) => send(channel, payload),
    log: (...parts) => log('economy popout:', ...parts)
  });
  economyLive = createGegenschlagService({
    getSettings: () => s(),
    getEnv: () => env,
    getUserData: () => app.getPath('userData'),
    getResourcesPath: () => process.resourcesPath,
    getPlatform: () => process.platform,
    getRepoRoot: () => path.join(__dirname, '..'),
    getAppVersion: () => app.getVersion(),
    log: (...parts) => log(...parts),
    emit: (channel, payload) => {
      send(channel, payload);
      economyPopout?.send(channel, payload);
    }
  });
  registerIpc();
  createWindow();
  scheduleAutoCheck();
  startAutoProcessing();
  // Local-only status refresh so Settings has data without an automatic network check.
  setTimeout(() => {
    if (currentCapabilities().hlae) assetsBridge.refreshStatusCache().catch(e => log('assets status:', e.message));
  }, 1500);
});

app.on('window-all-closed', async () => {
  perf.mark('main:window-all-closed');
  perf.flush();
  recorder?.cancel();
  try {
    await sessions.stop({ timeoutMs: 1500 });
  } catch (e) {
    log('quit: closing CS2 failed', e.message);
  }
  try {
    await economyLive?.stop({ timeoutMs: 1500 });
  } catch (e) {
    log('quit: stopping economy sidecar failed', e.message);
  }
  economyPopout?.destroy();
  store?.flush();
  app.quit();
});
// An update downloaded in the background installs when DemoLab closes (silently, without starting it again).
app.on('will-quit', () => {
  economyPopout?.destroy();
  economyLive?.stop({ timeoutMs: 1000 }).catch(() => {});
  globalShortcut.unregisterAll();
  if (!currentCapabilities().updater) return;
  if (updating || updater?.state().status !== 'ready' || !s().updates.auto) return;
  try {
    updater.install({ relaunch: false });
  } catch (e) {
    log('update on quit failed:', e.message);
  }
});
