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
const { createAssetBridge } = require('./lib/recordingAssetBridge');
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
const { createFinishKey } = require('./lib/finishKey');
const { createTrainingService, TRAINING_DEMO } = require('./lib/trainingService');
const { registerTrainingIpc } = require('./lib/trainingIpc');
const { createAutoProcess } = require('./lib/autoProcess');
const { createDownloadsService } = require('./lib/downloadsService');
const { registerDownloadsIpc } = require('./lib/downloadsIpc');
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
let trainingService = null;
let autoProcess = null;
let downloadsService = null;
let economyLive = null; // lazy Gegenschlag live-economy sidecar service (starts on first Economy open)
let economyPopout = null; // compact always-on-top Economy companion window (singleton)
let watching = null; // the "Watch in CS2" / "Practice in CS2" request being opened
let ffmpegFound = null;
function resolveFfmpegPath() {
  return ffmpeg.resolve(String(process.env.DEMOLAB_FFMPEG_PATH || '').trim(), { userData: app.getPath('userData') });
}
// Single-owner CS2 lifecycle guard and the shared Watch/Practice/training/scenario session manager.
const cs2Ownership = createCs2Ownership();
let finishKey = null;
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
      onChange: () => finishKey?.sync()
    }),
  startupWaitMs: () => s().timing.startupWait * 1000,
  log: m => log('watch:', m),
  onChange: () => finishKey?.sync()
});
finishKey = createFinishKey({
  globalShortcut,
  sessions,
  getTraining: () => trainingService?.getTraining() || null,
  getWatching: () => watching,
  log
});
const syncFinishKey = () => finishKey.sync();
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
  const { resolveParser } = require('./lib/runtimePaths');
  return resolveParser({
    repoRoot: path.join(__dirname, '..'),
    platform: process.platform,
    arch: process.arch,
    env: process.env
  }).parserSource;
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

// Local-corpus baseline/candidate analysis lives in lib/demoService.js.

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

function registerIpc() {
  registerShellIpc({
    handle,
    dialog,
    shell,
    nativeImage,
    getWindow: () => win,
    trMain,
    setAppIcon: img => {
      autoProcess.setIcon(img);
    }
  });
  registerAppIpc({
    handle, fs, path, app, shell, s, settings, env, log, send, localeCatalog, systemLocale, syncMainLanguage,
    resolveRecordingHelperInfo, ffmpeg, hlae, hlaeDir, hlaeOverrideWarning, pinsSummary, loadManifest,
    repoRoot: path.join(__dirname, '..'), outputDir, mySteamId, isCs2Running, currentCapabilities,
    requireCapability, parserThreads, refreshEnv, watchDemoFolders: () => autoProcess.watchDemoFolders(), inventory,
    steamClient, investments, community, localCurrency, updater, assetsBridge, captureSite, avatars,
    getEncoderReady: () => encoderReady, setEncoderReady: v => { encoderReady = v; },
    getFfmpegFound: () => ffmpegFound, setCommunityState: v => { communityState = v; },
    getMarketImportRunning: () => marketImportRunning, setMarketImportRunning: v => { marketImportRunning = v; },
    getRecorder: () => recorder, getAutoRunning: () => autoProcess.getRunning(), setUpdating: v => { updating = v; },
    getDependenciesSummary: () => dependenciesManager?.getSummary() || null
  });
  registerDownloadsIpc({
    handle, log, getDownloader: () => downloader, checkMatches: downloadsService.checkMatches,
    getCommunityState: () => communityState, setCommunityState: v => { communityState = v; }, signIn, signOut,
    autoStatus: () => autoProcess.autoStatus()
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
    getTraining: () => trainingService?.getTraining() || null, getWatching: () => watching, getFfmpegFound: () => ffmpegFound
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
    getTraining: () => trainingService?.getTraining() || null, getEnv: () => env
  });
  registerTrainingIpc({
    handle, fs, path, net, shell, log, requireCapability, trainingService, gallery, utility,
    getUserData: () => app.getPath('userData')
  });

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
    fs, path, app, net, Worker, Notification, log, send, trMain, ClipTiming, decode,
    buildParserHealthState, unpackTrack, buildReplayPayload, heatPoints, matchSummary, roundPositions,
    aimTotals, reviewDeaths, deathTagCounts, buildMatchStats, utilityStats, gameMode, decodeCrosshair, buildWeapons,
    reactionsOf, buildBaseline, deriveReviewEvents, mergeReviewFlags, buildDemoCandidatePool, rankForStack,
    toHighlightView, matchScore, playerStats, participantsOf,
    INTEGRITY_VERSION, AIM_VERSION, ROUNDS_VERSION, MOVES_VERSION, SNAPSHOT_VERSION, META_VERSION,
    PROFILE_VERSION, DEATHS_VERSION, BASELINE_VERSION, REVIEW_FLAGS_VERSION, CANDIDATES_VERSION,
    currentCapabilities, parserSource, parserBuild, mySteamId, isCs2Running,
    trainingDemo: TRAINING_DEMO, parseWorkerPath: path.join(__dirname, 'lib', 'parseWorker.js'), store,
    getSettings: s, getEnv: () => env, getWin: () => win, getDownloader: () => downloader,
    getNotificationIcon: () => autoProcess?.getIcon() || null
  });
  perf.mark('main:core-ready');
  trainingService = createTrainingService({
    getUserData: () => app.getPath('userData'),
    getSettings: s,
    updateSettings: patch => settings.update(patch),
    getEnv: () => env,
    getStore: () => store,
    log,
    send,
    mySteamId,
    sessions,
    cs2Ownership,
    hlae,
    hlaeDir,
    syncFinishKey,
    getRecorder: () => recorder,
    getWatching: () => watching,
    scanDemos,
    parseWorkerPath: path.join(__dirname, 'lib', 'parseWorker.js'),
    loadMap
  });
  autoProcess = createAutoProcess({
    fs,
    path,
    Notification,
    getSettings: s,
    updateSettings: patch => settings.update(patch),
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
    getWin: () => win,
    trainingDemo: TRAINING_DEMO
  });
  downloadsService = createDownloadsService({
    fs,
    path,
    getSettings: s,
    log,
    send,
    getEnv: () => env,
    isCs2Running,
    currentCapabilities,
    getDownloader: () => downloader,
    community,
    fetchGcMatches,
    getUpdater: () => updater,
    demoFolders,
    readCache,
    trainingDemo: TRAINING_DEMO,
    getCommunityState: () => communityState,
    setCommunityState: v => {
      communityState = v;
    },
    getRecorder: () => recorder
  });
  matchStacks = new MatchStacks(app.getPath('userData'));
  utility = new UtilityStore(app.getPath('userData'));
  hltv = new Hltv(path.join(app.getPath('userData'), 'hltv.json'));
  replay3d = new Replay3d({
    root: path.join(__dirname, '..'),
    resources: app.isPackaged ? process.resourcesPath : null,
    userData: app.getPath('userData'),
    env: process.env,
    settings: s(),
    log
  });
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
        autoProcess.autoCandidate(e.file);
      }
      if (e.failed) log('download failed', e.failed, e.error);
      if (e.saveError) log('could not save matches.json:', e.saveError);
      send('downloads:update', e);
    },
    findExisting: downloadsService.findExisting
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
    fetchImpl: (url, init) => net.fetch(url, init),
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
  downloadsService.scheduleAutoCheck();
  autoProcess.startAutoProcessing();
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
