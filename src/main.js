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
const { registerEconomyCaptureIpc } = require('./lib/economyCaptureIpc');
const { registerEconomyFoundationIpc } = require('./lib/economyFoundationIpc');
const { registerShellIpc } = require('./lib/shellIpc');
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
const { createDemoService } = require('./lib/demoService');
const { registerDemoIpc } = require('./lib/demoIpc');
const { registerUtilityIpc } = require('./lib/utilityIpc');
const { registerClipsIpc } = require('./lib/clipsIpc');
const { registerAppIpc } = require('./lib/appIpc');
const { createRuntimeDependencyManager } = require('./lib/runtimeDependencyManager');
const { registerRuntimeDependencyIpc } = require('./lib/runtimeDependencyIpc');
const { registerRecordingIpc } = require('./lib/recordingIpc');
const { registerPreviewIpc } = require('./lib/previewIpc');
const { registerSessionIpc } = require('./lib/sessionIpc');
const { createMainWindow } = require('./lib/appWindow');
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
const { reviewDeaths, deathTagCounts, DEATHS_VERSION } = require('./lib/deaths');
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
let dependenciesManager = null;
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
  win = createMainWindow({
    app,
    BrowserWindow,
    Menu,
    screen,
    path,
    fs,
    perf,
    log,
    preloadPath: path.join(__dirname, 'preload.js'),
    rendererPath: path.join(__dirname, 'renderer', 'index.html'),
    onClosed: () => economyPopout?.destroy()
  });
}

// Demo discovery/parsing and candidate analysis live in lib/demoService.js (created in app.whenReady).

// ---------- Demo service forwarding ----------
// Created in app.whenReady once the DemoStore exists; existing call sites stay unchanged.
let demoService = null;
const bindDemo = name => (...args) => demoService[name](...args);
const demoFolders = bindDemo('demoFolders');
const matchDate = bindDemo('matchDate');
const readCache = bindDemo('readCache');
const parserHealthState = bindDemo('parserHealthState');
const emitParserHealth = bindDemo('emitParserHealth');
const parseDemo = bindDemo('parseDemo');
const geometryDir = bindDemo('geometryDir');
const demoIntegrity = bindDemo('demoIntegrity');
const demoRounds = bindDemo('demoRounds');
const demoMoves = bindDemo('demoMoves');
const demoSnapshots = bindDemo('demoSnapshots');
const demoData = bindDemo('demoData');
const replayPayload = bindDemo('replayPayload');
const heatOf = bindDemo('heatOf');
const scanDemos = bindDemo('scanDemos');
const summaryOf = bindDemo('summaryOf');
const positionsOf = bindDemo('positionsOf');
const aimSummaryOf = bindDemo('aimSummaryOf');
const deathsOf = bindDemo('deathsOf');
const lobbyOf = bindDemo('lobbyOf');
const metaOf = bindDemo('metaOf');
const deathCounts = bindDemo('deathCounts');
const weaponTotalsOf = bindDemo('weaponTotalsOf');
const fillRounds = bindDemo('fillRounds');
const aimBatchStatus = bindDemo('aimBatchStatus');
const runAimBatch = bindDemo('runAimBatch');
const aimFactsOf = bindDemo('aimFactsOf');
const coreNameOf = bindDemo('coreNameOf');
const baselineSync = bindDemo('baselineSync');
const candidatePoolCached = bindDemo('candidatePoolCached');
const candidatePoolOf = bindDemo('candidatePoolOf');
const analysisFromPool = bindDemo('analysisFromPool');
const analysis = bindDemo('analysis');
const candidateViewOf = bindDemo('candidateViewOf');

function parserThreads(lowEnd) {
  if (lowEnd) process.env.RAYON_NUM_THREADS = '2';
  else delete process.env.RAYON_NUM_THREADS;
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

// Local-corpus baseline/candidate analysis lives in lib/demoService.js.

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
      `HLAE_MISSING: Training in CS2 needs HLAE, which is not installed or incomplete in ${hlaeDir()} (missing: ${missing.join(', ')}). Install it from Settings → Dependencies (Install / update recording components).`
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
      `HLAE_MISSING: Recording in CS2 needs HLAE, which is not installed or incomplete in ${hlaeDir()} (missing: ${missing.join(', ')}). Install it from Settings → Dependencies (Install / update recording components).`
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
      const response = { ok: false, error: trMain(err.message || String(err)) };
      if (err && typeof err.code === 'string' && err.code) response.code = err.code;
      return response;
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
  registerShellIpc({
    handle,
    dialog,
    shell,
    nativeImage,
    getWindow: () => win,
    trMain,
    setAppIcon: img => {
      auto.icon = img;
    }
  });
  registerAppIpc({
    handle, fs, path, app, shell, s, settings, env, log, send, localeCatalog, systemLocale, syncMainLanguage,
    resolveRecordingHelperInfo, ffmpeg, hlae, hlaeDir, hlaeOverrideWarning, pinsSummary, loadManifest,
    repoRoot: path.join(__dirname, '..'), outputDir, mySteamId, isCs2Running, currentCapabilities,
    requireCapability, parserThreads, refreshEnv, watchDemoFolders, inventory, steamClient, investments,
    community, localCurrency, signIn, signOut, downloader, checkMatches, updater, assetsBridge,
    normalizeAssetInput, captureSite, avatars, autoStatus,
    getEncoderReady: () => encoderReady, setEncoderReady: v => { encoderReady = v; },
    getFfmpegFound: () => ffmpegFound, getCommunityState: () => communityState,
    setCommunityState: v => { communityState = v; }, getMarketImportRunning: () => marketImportRunning,
    setMarketImportRunning: v => { marketImportRunning = v; }, getRecorder: () => recorder,
    getAutoRunning: () => auto.running, setUpdating: v => { updating = v; },
    getDependenciesSummary: () => dependenciesManager?.getSummary() || null
  });
  registerRuntimeDependencyIpc({
    handle,
    manager: dependenciesManager,
    log: (...parts) => log('dependencies:', ...parts)
  });
  registerDemoIpc({
    handle, fs, path, s, log, send, mySteamId, requireCapability, env, store, matchStacks, hltv, replay3d, themeArt,
    ClipTiming, gameMode, AIM_VERSION, INTEGRITY_VERSION, effectiveStack, rankForStack, toHighlightView, matchScore,
    playerStats, participantsOf, buildMatchStats, buildWeapons, buildRounds, summarizeAim, scoreIntegrity,
    baselineSummary, comparePlayerToBaseline, playerAimSamples,
    radarMapsPath: path.join(__dirname, 'renderer', 'radar', 'maps.json'),
    benchmarksPath: path.join(__dirname, 'data', 'benchmarks.json'),
    scanDemos, parseDemo, replayPayload, demoData, demoIntegrity, demoRounds, heatOf, summaryOf, positionsOf, readCache,
    aimSummaryOf, deathsOf, lobbyOf, metaOf, deathCounts, weaponTotalsOf, roundsFailed: demoService.roundsFailed,
    needsMoves: (...args) => demoService.needsMoves(...args), needsMeta: (...args) => demoService.needsMeta(...args),
    fillRounds, aimBatchStatus, getAimBatch: () => demoService.getAimBatch(), runAimBatch,
    aimFactsOf, coreNameOf, baselineSync, candidatePoolCached, candidatePoolOf, analysisFromPool, analysis,
    parserHealthState, emitParserHealth
  });
  registerRecordingIpc({
    handle, fs, path, app, s, log, send, ffmpeg, hlae, hlaeDir, store, library, presetCatalog, ClipTiming,
    runRecording, buildRecordingJob, readCustomPresets, resolveRecordingHelperInfo, matchDate, parseDemo,
    candidatePoolOf, outputDir, requireCapability, cs2Ownership, sessions, downloader, trMain, Cancelled,
    repoRoot: path.join(__dirname, '..'),
    getRecorder: () => recorder, setRecorder: v => { recorder = v; }, getEnv: () => env,
    getTraining: () => training, getWatching: () => watching, getFfmpegFound: () => ffmpegFound
  });
  registerPreviewIpc({
    handle, fs, path, app, s, store, ClipTiming, ClipPreviewMap, buildRecordingJob, readCustomPresets,
    resolvePreset, matchDate, demoData, candidatePoolOf, replayPayload
  });
  registerSessionIpc({
    handle, path, requireCapability, cs2Ownership, sessions, hlae, hlaeDir, demoRef, parseDemo,
    resolvePlayerIdentity, normalizeSlot, safeConsoleName, prepareWatchCommands, preparePracticeLoadCommands,
    preparePracticeServerCommands, preparePracticeGotoCommands, loadMap, syncFinishKey,
    getRecorder: () => recorder, getWatching: () => watching, setWatching: v => { watching = v; },
    getTraining: () => training, getEnv: () => env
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

  registerUtilityIpc({
    handle, fs, path, net, nativeImage, log, env, mySteamId, utility, gallery, quaxUpload, imageBackup,
    matchesImage, REMOTE_IMAGE, steamScreenshots, shareCode, shortCode, readCodes, sameLineup
  });
  registerClipsIpc({
    handle, fs, path, app, s, log, send, ffmpeg, shell, share, gallery, ClipTiming, writeEditorHandoffBundle, quaxUpload,
    GALLERY_SHORT, isPageLink, scanDemos, parseDemo, candidateViewOf, library, outputDir, sizeProbeCache, mySteamId,
    avatars, themeArt, demoData, demoRounds, buildRounds, getEncoderReady: () => encoderReady,
    getFfmpegFound: () => ffmpegFound
  });
  registerEconomyLiveIpc({
    handle,
    service: economyLive,
    popout: economyPopout,
    updateSettings: patch => {
      settings.update({ economyLive: { ...(s().economyLive || {}), ...patch } });
    },
    getI18n: () => ({
      catalog: localeCatalog,
      systemLocale: systemLocale(),
      language: s().language || '',
      forcedLanguage: ['en', 'hu'].includes(process.env.DEMOLAB_LANG) ? process.env.DEMOLAB_LANG : ''
    }),
    log: (...parts) => log(...parts)
  });
  registerEconomyCaptureIpc({ handle, service: economyLive });
  registerEconomyFoundationIpc({ handle, service: economyLive });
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

// First-launch derived aggregates (profile/lobby/weapons) are computed from the stored demo facts
// and cached in derived.json. Warm them one demo per tick while the renderer loads its scripts so
// the first renderer requests hit the caches instead of blocking main on a cold multi-demo scan.
// Yields between demos so startup IPC stays responsive; fully idempotent with the handlers' caches.
function warmColdAggregates() {
  let list = [];
  const seen = new Set();
  try {
    for (const d of scanDemos()) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      list.push(d);
    }
  } catch (e) {
    log('warmup: scan failed', e.message);
    return;
  }
  if (!list.length) return;
  const me = mySteamId();
  let phase = 0;
  let i = 0;
  const step = () => {
    try {
      if (phase === 0) {
        if (i >= list.length) {
          phase = 1;
          i = 0;
        } else {
          const d = list[i++];
          if (me) summaryOf(d.id, me);
        }
      } else if (phase === 1) {
        if (i >= list.length) {
          phase = 2;
          i = 0;
        } else {
          lobbyOf(list[i++].id);
        }
      } else if (phase === 2) {
        if (i >= list.length) {
          perf.mark('main:warmup-done');
          return;
        }
        const d = list[i++];
        if (me) weaponTotalsOf(d.id, me);
      }
    } catch (e) {
      log('warmup:', e.message);
    }
    setImmediate(step);
  };
  setImmediate(step);
}

app.whenReady().then(() => {
  perf.mark('main:app-ready');
  syncFinishKey();
  // Installed builds: the Start menu shortcut carries this ID, which Windows needs to show notifications.
  if (app.isPackaged) app.setAppUserModelId('com.demolab.cs2');
  settings = new Settings(app.getPath('userData'));
  parserThreads(settings.get().lowEnd);
  store = new DemoStore(app.getPath('userData'), DATA_VERSION, parserBuild());
  demoService = createDemoService({
    fs, path, app, net, Worker, Notification, log, send, trMain, ClipTiming, decode, ensureGeometry,
    buildParserHealthState, unpackTrack, buildReplayPayload, heatPoints, matchSummary, roundPositions,
    aimTotals, reviewDeaths, deathTagCounts, buildMatchStats, utilityStats, gameMode, decodeCrosshair, buildWeapons,
    reactionsOf, buildBaseline, deriveReviewEvents, mergeReviewFlags, buildDemoCandidatePool, rankForStack,
    toHighlightView, matchScore, playerStats, participantsOf,
    INTEGRITY_VERSION, AIM_VERSION, ROUNDS_VERSION, MOVES_VERSION, SNAPSHOT_VERSION, META_VERSION,
    PROFILE_VERSION, DEATHS_VERSION, BASELINE_VERSION, REVIEW_FLAGS_VERSION, CANDIDATES_VERSION,
    currentCapabilities, parserSource, parserBuild, mySteamId, isCs2Running,
    trainingDemo: TRAINING_DEMO, parseWorkerPath: path.join(__dirname, 'lib', 'parseWorker.js'), store,
    getSettings: s, getEnv: () => env, getWin: () => win, getDownloader: () => downloader,
    getNotificationIcon: () => auto.icon
  });
  perf.mark('main:core-ready');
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
  perf.mark('main:services-ready');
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
    emit: (channel, payload) => {
      send(channel, payload);
      if (channel === 'assets:update') dependenciesManager?.ingestAssetEvent(payload);
    }
  });
  perf.mark('main:env-ready');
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
  perf.mark('main:services-all');
  // Create the window before the optional service wiring and IPC registration so renderer script
  // loading overlaps them; the renderer only starts invoking channels after DOMContentLoaded.
  createWindow();
  perf.mark('main:window-created');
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
    getRecordingActive: () => !!recorder || cs2Ownership.is('recording'),
    getCs2Owner: () => cs2Ownership.current(),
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
  dependenciesManager = createRuntimeDependencyManager({
    root: path.join(__dirname, '..'),
    userData: app.getPath('userData'),
    resourcesPath: app.isPackaged ? process.resourcesPath : '',
    platform: process.platform,
    arch: process.arch,
    env: process.env,
    getSettings: () => s(),
    getEnv: () => env,
    assetsBridge,
    getGegenschlagStatus: () => economyLive?.getStatus() || null,
    getBlockedReason: () => {
      if (recorder || cs2Ownership.is('recording')) return 'Wait until the recording is finished.';
      if (isCs2Running()) return 'Close CS2 before updating recording assets.';
      return '';
    },
    onUpdated: async () => {
      refreshEnv();
    },
    emit: (channel, payload) => send(channel, payload),
    log: (...parts) => log('dependencies:', ...parts)
  });
  registerIpc();
  perf.mark('main:ipc-ready');
  dependenciesManager.getState().catch(e => log('dependencies: initial state failed:', e.message));
  scheduleAutoCheck();
  startAutoProcessing();
  perf.mark('main:background-started');
  warmColdAggregates();
  // Local-only status refresh so Settings has data without an automatic network check.
  setTimeout(() => {
    if (currentCapabilities().hlae) {
      assetsBridge
        .refreshStatusCache()
        .then(() => dependenciesManager?.refresh({ includeHello: false }))
        .catch(e => log('assets status:', e.message));
    }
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
