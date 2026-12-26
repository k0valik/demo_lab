// Headless visual check: builds the Linux unpacked app (unless --no-build), starts it with the
// existing DEMOLAB_HIDDEN/DEMOLAB_SHOTS dev aids, and saves page screenshots under the project-local
// gitignored screenshots/<timestamp>/ folder. App data is kept in screenshots/.userdata so parsed
// demo caches persist between runs.
//
//   pnpm run screenshots
//   pnpm run screenshots -- --no-build
//   pnpm run screenshots -- --pages overview,highlights,settings
//   pnpm run screenshots -- --demos /path/to/demos --steamid 7656...
//   pnpm run screenshots -- --fresh   (clear screenshots/.userdata first)
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const argValue = name => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const hasFlag = name => args.includes(name);

const PAGE_DEFS = [
  {
    name: 'overview',
    eval: "showView('overview')",
    waitFor: "!document.querySelector('#view-overview .spinner') && state.demos.every(d => d.summary || d.failed)",
    timeout: 60000,
    wait: 1200
  },
  { name: 'matches', eval: "showView('matches')", wait: 1200 },
  {
    name: 'highlights',
    eval: "showView('highlights')",
    waitFor: 'state.hl && !state.hl.loading && state.hl.items !== null',
    timeout: 30000,
    wait: 1200
  },
  {
    name: 'highlights-by-match',
    eval: "showView('highlights'); setTimeout(() => { state.hl.sort = 'match'; state.hl.limit = 60; renderHighlights(false); }, 900)",
    waitFor:
      "state.hl && !state.hl.loading && state.hl.items !== null && state.hl.sort === 'match' && !!document.querySelector('.hl-match-group')",
    timeout: 30000,
    wait: 1200
  },
  {
    name: 'highlights-queued',
    eval: "showView('highlights'); setTimeout(() => { const items = state.hl.items || []; for (const item of items.slice(0, 2)) state.hl.queue.set(JSON.stringify([item.demo.id, item.player.steamid, item.highlight.id]), item); state.hl.queueOpen = true; renderHighlights(false); }, 900)",
    waitFor: 'state.hl && !state.hl.loading && state.hl.items !== null && state.hl.queue.size > 0',
    timeout: 30000,
    wait: 1200
  },
  {
    name: 'highlights-match',
    eval: "showView('highlights'); if (state.hl) { state.hl.queue.clear(); state.hl.queueOpen = false; Object.assign(state.hl, { demo: null, maps: new Set(), bannedMaps: new Set(), q: '', weapons: new Set(), stars: 0, tags: new Set(), side: 'all', hsOnly: false, notClipped: false, sort: 'score' }); } const hlMatchPoll = setInterval(() => { const cards = document.querySelectorAll('.hl-match-card:not(.hl-match-all)'); if (state.hl?.items && cards[1]) { clearInterval(hlMatchPoll); cards[1].click(); } }, 200)",
    waitFor: 'state.hl && !state.hl.loading && state.hl.items !== null && !!state.hl.demo',
    timeout: 30000,
    wait: 1000
  },
  {
    name: 'highlights-stack',
    eval: "showView('highlights'); if (state.hl) { state.hl.queue.clear(); state.hl.queueOpen = false; Object.assign(state.hl, { demo: null, maps: new Set(), bannedMaps: new Set(), q: '', weapons: new Set(), stars: 0, tags: new Set(), side: 'all', hsOnly: false, notClipped: false, sort: 'score' }); } const hlStackPoll = setInterval(() => { const st = state.hl; const cards = [...document.querySelectorAll('.hl-match-card:not(.hl-match-all)')]; if (!st?.matches || !cards.length) return; if (!st.demo) { const anchor = state.who || state.env?.mySteamId || null; const idx = st.matches.findIndex(m => m.participants?.some(p => p.steamid === anchor)); (cards[idx >= 0 ? idx : 0] || cards[0]).click(); return; } const btn = document.querySelector('.hl-stack-suggest'); if (btn) { clearInterval(hlStackPoll); btn.click(); } }, 300)",
    waitFor:
      'state.hl && !state.hl.loading && state.hl.demo && (state.hl.matches?.find(m => m.id === state.hl.demo)?.effectiveStack?.length || 0) > 1',
    timeout: 30000,
    wait: 1200
  },
  {
    name: 'highlights-map',
    eval: "setTimeout(() => openHighlightStudio({ map: state.demos.find(d => d.summary?.map)?.summary.map || 'de_nuke' }), 400)",
    waitFor: "state.view === 'highlights' && !!state.hl && !state.hl.loading && state.hl.maps.size === 1",
    timeout: 30000,
    wait: 1200
  },
  { name: 'aim', eval: "showView('aim')", wait: 1200 },
  { name: 'maps', eval: "showView('maps')", wait: 1200 },
  {
    name: 'map-detail',
    eval: "showView('maps'); const mpPoll = setInterval(() => { const card = document.querySelector('.map-card'); if (card) { clearInterval(mpPoll); card.click(); } }, 200)",
    waitFor: "state.view === 'maps' && !!state.mp.map && !state.mp.loading && !!state.mp.data",
    timeout: 60000,
    wait: 1600
  },
  { name: 'compare', eval: "showView('compare')", wait: 1200 },
  { name: 'clips', eval: "showView('clips')", wait: 1500 },
  { name: 'training', eval: "showView('training')", wait: 1800 },
  { name: 'downloads', eval: "showView('downloads')", wait: 1200 },
  {
    name: 'economy',
    eval: "showView('economy')",
    waitFor: 'state.economyLive && !state.economyLive.loading',
    timeout: 30000,
    wait: 1800
  },
  {
    name: 'economy-detail',
    eval: "showView('economy'); setTimeout(() => document.querySelector('.econ-history-card')?.scrollIntoView({ block: 'start' }), 500)",
    waitFor: 'state.economyLive && !state.economyLive.loading && !!document.querySelector(".econ-history-card")',
    timeout: 30000,
    wait: 1800
  },
  {
    name: 'economy-replay',
    eval: "showView('economy'); setTimeout(() => document.querySelector('.econ-replay-card')?.scrollIntoView({ block: 'start' }), 700)",
    waitFor: 'state.economyLive && !state.economyLive.loading && !!document.querySelector(".econ-replay-card")',
    timeout: 30000,
    wait: 1800
  },
  {
    name: 'economy-capture',
    eval: "showView('economy'); setTimeout(() => document.querySelector('.econ-capture-card')?.scrollIntoView({ block: 'start' }), 600)",
    waitFor:
      'state.economyLive && !state.economyLive.loading && !!document.querySelector(".econ-capture-card .econ-capture-preview-img")',
    timeout: 30000,
    wait: 1800
  },
  {
    name: 'economy-foundation',
    eval: "showView('economy'); setTimeout(() => document.querySelector('.econ-foundation-card')?.scrollIntoView({ block: 'start' }), 600)",
    waitFor:
      'state.economyLive && !state.economyLive.loading && !!document.querySelector(".econ-foundation-card .econ-foundation-estimate")',
    timeout: 30000,
    wait: 1800
  },
  {
    name: 'economy-foundation-forecast',
    eval: "showView('economy'); setTimeout(() => document.querySelector('.econ-foundation-card .econ-foundation-forecast')?.scrollIntoView({ block: 'start' }), 700)",
    waitFor:
      'state.economyLive && !state.economyLive.loading && !!document.querySelector(".econ-foundation-card .econ-foundation-forecast")',
    timeout: 30000,
    wait: 1800
  },
  {
    name: 'economy-foundation-smooth',
    eval: "showView('economy'); setTimeout(() => document.querySelector('.econ-foundation-card .econ-foundation-smooth')?.scrollIntoView({ block: 'start' }), 800)",
    waitFor:
      'state.economyLive && !state.economyLive.loading && !!document.querySelector(".econ-foundation-card .econ-foundation-smooth")',
    timeout: 30000,
    wait: 1800
  },
  {
    name: 'economy-session-smooth',
    eval: "showView('economy'); setTimeout(() => document.querySelector('.econ-session-smooth-card .econ-session-smooth-result')?.scrollIntoView({ block: 'start' }), 800)",
    waitFor:
      'state.economyLive && !state.economyLive.loading && !!document.querySelector(".econ-session-smooth-card .econ-session-smooth-result")',
    timeout: 30000,
    wait: 1800
  },
  {
    name: 'economy-adaptive',
    eval: "showView('economy'); setTimeout(() => document.querySelector('.econ-adaptive-card')?.scrollIntoView({ block: 'start' }), 600)",
    waitFor:
      'state.economyLive && !state.economyLive.loading && !!document.querySelector(".econ-adaptive-card .econ-foundation-observations")',
    timeout: 30000,
    wait: 1800
  },
  {
    name: 'dependencies-onboarding',
    eval: buildDependencyFixtureEval('onboarding'),
    waitFor: '!!document.querySelector(\'[data-dep-dialog="onboarding"]\')',
    timeout: 20000,
    wait: 1200
  },
  {
    name: 'dependencies-release',
    eval: buildDependencyFixtureEval('release'),
    waitFor: '!!document.querySelector(\'[data-dep-dialog="release"]\')',
    timeout: 20000,
    wait: 1200
  },
  {
    name: 'dependencies-geometry',
    eval: buildDependencyFixtureEval('geometry'),
    waitFor: '!!document.querySelector(\'[data-dep-dialog="geometry-consent"]\')',
    timeout: 20000,
    wait: 1200
  },
  {
    name: 'dependencies-onboarding-real',
    waitFor: 'state.dependencies && state.dependencies.data && !!document.querySelector(\'[data-dep-dialog="onboarding"]\')',
    timeout: 25000,
    wait: 1200
  },
  {
    name: 'dependencies-release-real',
    waitFor: 'state.dependencies && state.dependencies.data && !!document.querySelector(\'[data-dep-dialog="release"]\')',
    timeout: 25000,
    wait: 1200
  },
  {
    name: 'dependencies-preflight-real',
    eval:
      "(async () => { closeModal?.(); state.dependencies.onboardingShown = true; state.dependencies.releaseShown = true; await DependencyActions.load({ force: true }); await DependencyPreflight.open('economy'); })();",
    waitFor: '!!document.querySelector(\'[data-dep-dialog="preflight-economy"]\')',
    timeout: 25000,
    wait: 1200
  },
  {
    name: 'dependencies-center',
    eval:
      "(async () => { DependencyUI.closeActiveDialogs?.(); closeModal?.(); state.dependencies.onboardingShown = true; state.dependencies.releaseShown = true; if (state.dependencies.open) DependencyActions.closePopover(); await DependencyActions.load({ force: true }); document.querySelector('.dep-chip[data-chip=\"deps\"]')?.click(); })();",
    waitFor: 'state.dependencies && state.dependencies.open && !!document.querySelector("#dependencyCenter .dep-row")',
    timeout: 20000,
    wait: 1200
  },
  {
    name: 'dependencies-preflight-recording',
    eval: buildDependencyFixtureEval('preflight-recording'),
    waitFor: '!!document.querySelector(\'[data-dep-dialog="preflight-recording"]\')',
    timeout: 20000,
    wait: 1200
  },
  {
    name: 'dependencies-preflight-economy',
    eval: buildDependencyFixtureEval('preflight-economy'),
    waitFor: '!!document.querySelector(\'[data-dep-dialog="preflight-economy"]\')',
    timeout: 20000,
    wait: 1200
  },
  {
    name: 'dependencies-preflight-capture',
    eval: buildDependencyFixtureEval('preflight-capture'),
    waitFor: '!!document.querySelector(\'[data-dep-dialog="preflight-capture"]\')',
    timeout: 20000,
    wait: 1200
  },
  {
    name: 'dependencies-center-update-pill',
    eval:
      "(async () => { DependencyUI.closeActiveDialogs?.(); closeModal?.(); state.dependencies.onboardingShown = true; state.dependencies.releaseShown = true; if (state.dependencies.open) DependencyActions.closePopover(); await DependencyActions.load({ force: true }); const pill = document.querySelector('#updatePill'); if (pill) { pill.classList.remove('hidden'); pill.textContent = 'Update available'; } document.querySelector('.dep-chip[data-chip=\"deps\"]')?.click(); })();",
    waitFor:
      'state.dependencies && state.dependencies.open && !!document.querySelector("#updatePill:not(.hidden)") && !!document.querySelector("#dependencyCenter .dep-row")',
    timeout: 20000,
    wait: 1200
  },
  { name: 'settings', eval: "showView('settings')", wait: 1000 },
  { name: 'themes', eval: "showView('themes')", wait: 1500 },
  {
    name: 'match-deaths',
    eval: "openDemo(state.demos[0], undefined, 'deaths')",
    waitFor: "!state.analyzing && state.analysis && state.tab === 'deaths'",
    timeout: 60000,
    wait: 1200
  },
  {
    name: 'match-aim',
    // First geometry-dependent analysis shows the explicit consent dialog; choose "Not now" so
    // the radar fallback runs and the page settles (no automatic download).
    eval: "openDemo(state.demos[0], undefined, 'aim'); const aimConsentPoll = setInterval(() => { const later = document.querySelector('[data-dep-dialog=\"geometry-consent\"] [data-dep-action=\"geometry-later\"]'); if (later) { clearInterval(aimConsentPoll); later.click(); } }, 150); setTimeout(() => clearInterval(aimConsentPoll), 10000)",
    waitFor: "!state.analyzing && state.analysis && state.tab === 'aim' && state.aimRes?.id === state.demo?.id",
    timeout: 120000,
    wait: 1200
  },
  {
    name: 'match-weapons',
    eval: "openDemo(state.demos[0], undefined, 'weapons')",
    waitFor: "!state.analyzing && state.analysis && state.tab === 'weapons' && state.stats?.id === state.demo?.id",
    timeout: 60000,
    wait: 1200
  },
  {
    name: 'match-heatmap',
    eval: "openDemo(state.demos[0], undefined, 'heatmap')",
    waitFor: "!state.analyzing && state.analysis && state.tab === 'heatmap'",
    timeout: 60000,
    wait: 1600
  },
  {
    name: 'match-replay',
    eval: "openDemo(state.demos[0], undefined, 'radar')",
    waitFor: "!state.analyzing && state.analysis && state.tab === 'radar' && state.radar.data?.id === state.demo?.id",
    timeout: 60000,
    wait: 2200
  },
  {
    name: 'match-highlights',
    eval: "openDemo(state.demos.find(d => d.summary?.highlights > 0) || state.demos[0], undefined, 'highlights')",
    waitFor: "!state.analyzing && state.analysis && state.tab === 'highlights'",
    timeout: 60000,
    wait: 1200
  },
  {
    name: 'overview-edit',
    eval: "showView('overview'); setTimeout(() => customizeOverview(), 600)",
    waitFor: '!!state.ovEdit',
    timeout: 20000,
    wait: 1200
  },
  { name: 'utility', eval: "showView('utility')", wait: 1800 },
  { name: 'inventory', eval: "showView('inventory')", wait: 1800 },
  { name: 'investments', eval: "showView('investments')", wait: 1800 }
];
const DEFAULT_PAGE_NAMES = [
  'overview',
  'matches',
  'highlights',
  'aim',
  'maps',
  'compare',
  'clips',
  'training',
  'downloads',
  'settings',
  'themes'
];
if (hasFlag('--help') || hasFlag('-h')) {
  console.log(`Usage: pnpm run screenshots -- [options]
  --no-build          use existing dist/linux-unpacked instead of rebuilding
  --direct            run local electron devDependency against this repo instead of dist/linux-unpacked
  --economy-fixture <jsonl>  inject protocol fixture snapshot/replay into Economy shots (screenshots only)
  --out <dir>         write screenshots/manifest directly into this folder
  --pages a,b,c       pages to capture (default: ${DEFAULT_PAGE_NAMES.join(', ')}; extras: ${PAGE_DEFS.map(p => p.name)
    .filter(n => !DEFAULT_PAGE_NAMES.includes(n))
    .join(', ')})
  --demos <folder>    demo folder (default: project demos/ if present, else DEMOLAB_DEMO_DIR)
  --steamid <id>      SteamID64 to show as the active player (default: most frequent player in demos)
  --lang <en|hu|system> interface language (default: system; system locale is en-US unless --system-locale is set)
  --system-locale <locale> simulate the OS locale for first-run language detection (e.g. hu-HU)
  --fresh             remove screenshots/.userdata (or --userdata dir) before running
  --userdata <dir>    use a specific app-data folder (default screenshots/.userdata)
  --no-prefs-seed     do not pre-mark dependencies as onboarded/current (for real onboarding shots)
  --size <WxH>        window content size (default: 1920x1080; try 2560x1440 or 1100x680)
  --timeout <ms>      app timeout (default 120000)`);
  process.exit(0);
}

function timestamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

function uniqueDir(base) {
  let dir = base;
  for (let n = 2; fs.existsSync(dir); n++) dir = `${base}-${n}`;
  return dir;
}

function discoverSteamId(demosDir) {
  if (!demosDir || !fs.existsSync(demosDir)) return '';
  let parser;
  try {
    parser = require('../src/lib/parser');
  } catch {
    return '';
  }
  const counts = new Map();
  let files = [];
  try {
    files = fs
      .readdirSync(demosDir)
      .filter(f => /\.dem$/i.test(f))
      .sort();
  } catch {
    return '';
  }
  for (const file of files) {
    try {
      for (const p of parser.parsePlayerInfo(path.join(demosDir, file))) {
        if (!/^7656\d{13}$/.test(String(p.steamid || ''))) continue;
        counts.set(p.steamid, (counts.get(p.steamid) || 0) + 1);
      }
    } catch {}
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || '';
}

function runBuild(runDir) {
  console.log('Building unpacked Linux app (scripts/dist.js --dir)…');
  const logFile = path.join(runDir, 'build.log');
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'dist.js'), '--dir'], {
    cwd: root,
    encoding: 'utf8',
    env: process.env
  });
  fs.writeFileSync(logFile, `${r.stdout || ''}${r.stderr || ''}`);
  if (r.status !== 0) {
    console.error(`Build failed (exit ${r.status ?? 'signal'}). See ${path.relative(root, logFile)}`);
    process.exit(1);
  }
  console.log('Built dist/linux-unpacked');
}

const economyFixturePath = argValue('--economy-fixture');
const directMode = hasFlag('--direct');
const outOverride = argValue('--out');

function buildEconomyFixtureEval(fixturePath, { includeReplay = false } = {}) {
  const lines = fs
    .readFileSync(fixturePath, 'utf8')
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));
  const s2c = id => lines.find(record => record.dir === 's2c' && record.msg.id === id)?.msg?.result;
  const snapshot = s2c(4);
  const replay = s2c(5);
  const slice3Path = path.join(path.dirname(fixturePath), 'slice3.jsonl');
  let captureStatus = null;
  let capturePreflight = null;
  let captureFrame = null;
  let captureImage = null;
  if (fs.existsSync(slice3Path)) {
    const lines3 = fs
      .readFileSync(slice3Path, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));
    const s3 = id => lines3.find(record => record.dir === 's2c' && record.msg.id === id)?.msg?.result;
    captureStatus = s3(2);
    capturePreflight = s3(3);
    captureFrame = s3(6);
    const frameGet = s3(8);
    const sampleFile = path.join(root, 'tests', 'fixtures', 'gegenschlag-capture', 'frame-sample.jpg');
    captureImage = fs.existsSync(sampleFile)
      ? `data:image/jpeg;base64,${fs.readFileSync(sampleFile).toString('base64')}`
      : frameGet?.imageData || null;
    if (captureStatus && captureFrame) {
      captureStatus = { ...captureStatus, lastFrame: captureFrame, framesCaptured: 1, framesEvicted: 0, framesSkipped: 0 };
      captureFrame = { ...captureFrame, sessionId: captureStatus.sessionId || captureFrame.sessionId };
    }
  }
  const slice5Path = path.join(path.dirname(fixturePath), 'slice5.jsonl');
  let foundationStrategy = null;
  let foundationEstimate = null;
  let foundationForecast = null;
  let foundationObserve = null;
  let foundationSmooth = null;
  const iteration4Path = path.join(root, 'tests', 'fixtures', 'gegenschlag-iteration4', 'fixtures.json');
  if (fs.existsSync(slice5Path)) {
    const lines5 = fs
      .readFileSync(slice5Path, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));
    const s5 = id => lines5.find(record => record.dir === 's2c' && record.msg.id === id)?.msg?.result;
    foundationStrategy = s5(2) || null;
    foundationEstimate = s5(3) || null;
    foundationForecast = s5(4) || null;
    foundationObserve = s5(5) || null;
    if (foundationEstimate?.estimates) snapshot.economyEstimates = foundationEstimate.estimates;
    if (foundationForecast?.forecasts) snapshot.economyForecasts = foundationForecast.forecasts;
    if (foundationObserve?.summary) snapshot.economyObservations = foundationObserve.summary;
    if (foundationObserve?.adaptivePolicy) snapshot.economyAdaptive = foundationObserve.adaptivePolicy;
    if (foundationObserve?.behaviorOverlay) snapshot.behaviorOverlay = foundationObserve.behaviorOverlay;
  }
  if (fs.existsSync(iteration4Path)) {
    const iteration4 = JSON.parse(fs.readFileSync(iteration4Path, 'utf8'));
    if (iteration4.calibratedForecastResult) {
      foundationForecast = iteration4.calibratedForecastResult;
      if (iteration4.calibratedForecastResult.forecasts) snapshot.economyForecasts = iteration4.calibratedForecastResult.forecasts;
    }
    if (iteration4.playerSmoothingResult) foundationSmooth = iteration4.playerSmoothingResult;
  }
  const slice6Path = path.join(path.dirname(fixturePath), 'slice6.jsonl');
  let sessionSmoothResult = null;
  let replaySmoothing = null;
  if (fs.existsSync(slice6Path)) {
    const lines6 = fs
      .readFileSync(slice6Path, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));
    const s6 = id => lines6.find(record => record.dir === 's2c' && record.msg.id === id)?.msg?.result;
    sessionSmoothResult = s6(2) || null;
    replaySmoothing = s6(3)?.postMatchSmoothing || null;
    if (replay && replaySmoothing) replay.postMatchSmoothing = replaySmoothing;
  }
  const slice4Path = path.join(path.dirname(fixturePath), 'slice4.jsonl');
  if (fs.existsSync(slice4Path)) {
    const lines4 = fs
      .readFileSync(slice4Path, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));
    const enemyEconomy = lines4.find(record => record.dir === 's2c' && record.msg.id === 2)?.msg?.result?.enemyEconomy;
    if (enemyEconomy) snapshot.enemyEconomy = enemyEconomy;
  }
  const sessionList = s2c(11) || {
    sessions: [
      {
        sessionId: snapshot.sessionId,
        mapName: snapshot.match.map.value,
        mode: snapshot.match.mode.value,
        createdAtMs: 1766657000000,
        updatedAtMs: 1766657699500,
        lastPayloadAtMs: 1766657699500,
        payloadCount: snapshot.gsi.payloadCount,
        roundsSeen: 5,
        localSteamId: snapshot.localPlayer.steamId.value,
        side: snapshot.localPlayer.side.value,
        endedAtMs: null,
        rulesetVersion: snapshot.rulesetVersion,
        engineVersion: snapshot.engineVersion
      }
    ]
  };
  const status = {
    phase: 'running',
    running: true,
    started: true,
    hello: {
      engine: 'gegenschlag-engine',
      engineVersion: snapshot.engineVersion,
      protocol: snapshot.protocol,
      rulesetVersion: snapshot.rulesetVersion,
      features: [
        'gsi',
        'sessions',
        'economy-ledger',
        'suggestions',
        'manual-overrides',
        'vision-stub',
        'rules-parity',
        'replay-frames',
        'enemy-priors',
        'calibration',
        'enemy-economy',
        'obs-capture',
        'economy-foundation',
        'economy-forecast',
        'economy-observations',
        'economy-adaptive',
        ...(sessionSmoothResult ? ['economy-smoothing'] : [])
      ]
    },
    economyFeatures: {
      foundation: !!foundationStrategy,
      forecast: !!foundationForecast,
      observations: !!foundationObserve,
      adaptive: !!foundationStrategy,
      smooth: !!foundationStrategy,
      smoothing: !!sessionSmoothResult
    },
    vision: { available: false, provider: 'stub', capabilities: [] },
    engine: {
      engineVersion: snapshot.engineVersion,
      protocol: snapshot.protocol,
      rulesetVersion: snapshot.rulesetVersion,
      calibration: {
        version: snapshot.calibrationVersion || 'calibration-2025.12',
        source: snapshot.calibrationSource || 'builtin',
        rulesetVersion: snapshot.rulesetVersion,
        priceTableVersion: 'cs2-prices-2025.12'
      },
      retention: { maxSessions: null }
    },
    gsi: {
      running: true,
      port: 3791,
      boundAddr: '127.0.0.1:3791',
      cfgPath: '/home/demo/Counter-Strike Global Offensive/game/csgo/cfg/gamestate_integration_Gegenschlag.cfg',
      cfgInstalled: true,
      cfgMatchesCurrent: true,
      requiresCs2Restart: false,
      observerMode: false,
      localPlayerSteamId: snapshot.localPlayer.steamId.value,
      lastPayloadAtMs: snapshot.gsi.lastPayloadAtMs,
      payloadCount: snapshot.gsi.payloadCount,
      connected: true,
      sessionId: snapshot.sessionId,
      warnings: []
    },
    warnings: [],
    overrides: {},
    restart: null,
    platform: process.platform,
    capture: captureStatus,
    captureSupported: !!captureStatus,
    captureGuard: { recordingActive: false, cs2Owner: 'idle', startBlocked: false, reasonCode: null, reason: null },
    snapshotAtMs: snapshot.atMs,
    sessionId: snapshot.sessionId
  };
  return `(() => {
  const __status = ${JSON.stringify(status)};
  const __snapshot = ${JSON.stringify(snapshot)};
  const __sessions = ${JSON.stringify(sessionList)};
  const __replay = ${JSON.stringify(includeReplay ? replay : null)};
  const __capture = ${JSON.stringify(captureStatus)};
  const __preflight = ${JSON.stringify(capturePreflight)};
  const __frame = ${JSON.stringify(captureFrame)};
  const __image = ${JSON.stringify(captureImage)};
  const __foundationStrategy = ${JSON.stringify(foundationStrategy)};
  const __foundationEstimate = ${JSON.stringify(foundationEstimate)};
  const __foundationForecast = ${JSON.stringify(foundationForecast)};
  const __foundationObserve = ${JSON.stringify(foundationObserve)};
  const __foundationSmooth = ${JSON.stringify(foundationSmooth)};
  const __sessionSmoothResult = ${JSON.stringify(sessionSmoothResult)};
  state.economyLive = {
    active: false,
    started: true,
    loading: false,
    busy: '',
    status: null,
    snapshot: null,
    shaped: null,
    sessions: [],
    sessionsLoaded: true,
    sessionsLoading: false,
    sessionsError: '',
    overrides: {},
    form: EconomyShape.emptyManualDraft('local'),
    error: '',
    notice: '',
    lastWarning: null,
    popoutState: { open: false, alwaysOnTop: true, bounds: null },
    config: { port: '3791', observerMode: false },
    configTouched: false,
    replay: __replay && EconomyShape.shapeReplay ? EconomyShape.shapeReplay(__replay) : null,
    replayLoading: false,
    replayError: '',
    replaySessionId: __replay ? __replay.sessionId : '',
    lastUpdatedAt: 0,
    lastActivateAt: Date.now()
  };
  if (typeof EconomyFoundation !== 'undefined') {
    const f = EconomyFoundation.defaultState();
    if (__foundationStrategy) {
      f.strategy = EconomyShape.shapeStrategyResult(__foundationStrategy);
      f.vision = EconomyShape.shapeVisionStatus({ available: false, provider: 'stub', capabilities: [] });
      f.strategyLoadedAt = Date.now();
    }
    if (__foundationEstimate) f.estimateResult = EconomyShape.shapeEstimateResult(__foundationEstimate);
    if (__foundationForecast) f.forecastResult = EconomyShape.shapeForecastResult(__foundationForecast);
    if (__foundationObserve) {
      f.observeResult = EconomyShape.shapeObserveResult(__foundationObserve);
      f.observeLast = {
        sessionId: __foundationObserve.sessionId || '',
        reports: f.observeResult.reports || [],
        summary: f.observeResult.summary || null,
        updatesScored: f.observeResult.updatesScored || 0
      };
    }
    if (__foundationSmooth) {
      f.smoothResult = EconomyShape.shapeSmoothResult(__foundationSmooth);
      f.smoothMode = 'player_factored';
      f.smoothCausalPriors = true;
      f.lastSmoothPlayerRequested = true;
      f.smoothSource = 'sample';
    } else {
      f.smoothResult = EconomyShape.shapeSmoothResult({
        postMatch: true,
        causal: false,
        method: 'team_grid_map_smoother_v1',
        version: 'economy-postmatch-smoothing-2025.12.1',
        rounds: [
          {
            round: 1,
            preBuyMoney: { point: 20000, low: 17000, high: 23000 },
            postBuyMoney: { point: 10000, low: 9000, high: 11000 },
            spent: { point: 10000, low: 8000, high: 12000 },
            endCash: { point: 14000, low: 13000, high: 15000 },
            teamIncome: 4000,
            hasObservation: true,
            postMatch: true,
            causal: false,
            method: 'team_grid_map_smoother_v1',
            version: 'economy-postmatch-smoothing-2025.12.1',
            intervalNominalCoverage: 0.8,
            assumptions: ['post-match non-causal team-level smoother; never feeds live causal estimates automatically']
          }
        ]
      });
    }
    state.economyLive.foundation = f;
  }
  if (typeof EconomySessionSmooth !== 'undefined') {
    const ss = EconomySessionSmooth.defaultState();
    if (__sessionSmoothResult) {
      ss.result = EconomyShape.shapeSessionSmoothResult(__sessionSmoothResult);
      ss.sessionId = __sessionSmoothResult.sessionId || '';
    }
    state.economyLive.sessionSmooth = ss;
  }
  showView('economy');
  EconomyLive.handleUpdate({ type: 'snapshot', status: __status, snapshot: __snapshot });
  state.economyLive.sessions = __sessions.sessions || [];
  EconomyLive.handleUpdate({ type: 'state', status: __status, snapshot: __snapshot });
  if (__capture) {
    state.economyLive.capture = state.economyLive.capture || EconomyCapture.defaultState();
    state.economyLive.capture.supported = true;
    state.economyLive.capture.status = EconomyShape.shapeCaptureStatus(__capture);
    state.economyLive.capture.guard = __status.captureGuard;
    state.economyLive.capture.preflight = EconomyShape.shapeCapturePreflight(__preflight);
    const f = __frame ? EconomyShape.shapeCaptureFrame({ ...__frame, imageData: __image }) : null;
    state.economyLive.capture.frames = f ? [f] : [];
    state.economyLive.capture.framesSessionId = f?.sessionId || '';
    state.economyLive.capture.selectedFrameId = f?.frameId ?? null;
    state.economyLive.capture.selectedSessionId = f?.sessionId || '';
    state.economyLive.capture.selectedImage = __image;
    state.economyLive.capture.thumbs = f ? { [\`\${f.sessionId}:\${f.frameId}\`]: __image } : {};
    state.economyLive.capture.form = EconomyShape.captureFormFromStatus(state.economyLive.capture.status, state.economyLive.capture.preflight);
    state.economyLive.capture.formDirty = false;
    EconomyLive.handleUpdate({ type: 'capture.status', status: __status, snapshot: __snapshot, capture: __capture });
  }
})();`;
}

function buildDependencyFixtureEval(mode) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'vendor', 'runtime-dependencies', 'PIN.json'), 'utf8'));
  const dep = id => manifest.dependencies.find(entry => entry.id === id) || null;
  const targetFor = id => {
    const entry = dep(id);
    return entry?.targets?.['win32-x64'] || entry?.targets?.['linux-x64'] || {};
  };
  if (mode === 'onboarding') {
    const items = ['hlae', 'ffmpeg', 'geometry'].map(id => {
      const entry = dep(id);
      const target = targetFor(id);
      return {
        kind: 'download',
        id,
        title: entry.title,
        required: !entry.optional,
        optional: !!entry.optional,
        state: 'missing',
        needsAction: true,
        available: true,
        action: 'install',
        version: entry.pin.version,
        size: target.size || 0,
        license: entry.license,
        source: entry.source,
        url: target.url || '',
        sha256: target.sha256 || '',
        executor: entry.executor,
        selectedDefault: !entry.optional
      };
    });
    return `(async () => {
  closeModal?.();
  const __data = await api.dependenciesState();
  __data.preferences = { declined: [], lastSeenRelease: '', onboarded: false, dismissedRelease: '' };
  __data.onboarding = { pending: true, onboarded: false, items: ${JSON.stringify(items)} };
  __data.releaseUpdate = { ...( __data.releaseUpdate || {}), changed: false, pending: false };
  state.dependencies.onboardingShown = false;
  state.dependencies.releaseShown = true;
  DependencyActions.applyState(__data);
})();`;
  }
  if (mode === 'release') {
    const hlae = dep('hlae');
    const geometry = dep('geometry');
    const fraglight = dep('fraglight-engine');
    const items = [
      {
        kind: 'bundled',
        id: 'fraglight-engine',
        title: fraglight.title,
        optional: !!fraglight.optional,
        required: !fraglight.optional,
        version: fraglight.pin.version,
        fromVersion: '0.27.0',
        toVersion: fraglight.pin.version,
        state: 'ready',
        includedInApp: true,
        needsAction: false,
        action: null,
        selectedDefault: false
      },
      {
        kind: 'download',
        id: 'hlae',
        title: hlae.title,
        required: true,
        optional: false,
        needsAction: true,
        available: true,
        selectedDefault: true,
        state: 'outdated',
        version: hlae.pin.version,
        fromVersion: 'v2.192.0',
        toVersion: hlae.pin.version,
        size: targetFor('hlae').size || 0,
        license: hlae.license,
        source: hlae.source,
        url: targetFor('hlae').url || '',
        sha256: targetFor('hlae').sha256 || '',
        executor: hlae.executor
      },
      {
        kind: 'download',
        id: 'geometry',
        title: geometry.title,
        required: false,
        optional: true,
        needsAction: true,
        available: true,
        selectedDefault: false,
        state: 'missing',
        version: geometry.pin.version,
        fromVersion: '',
        toVersion: geometry.pin.version,
        added: true,
        size: targetFor('geometry').size || 0,
        license: geometry.license,
        source: geometry.source,
        url: targetFor('geometry').url || '',
        sha256: targetFor('geometry').sha256 || '',
        executor: geometry.executor
      },
      { kind: 'removed', id: 'legacy-asset', title: 'Legacy pinned asset', fromVersion: '1.0.0', version: '1.0.0', needsAction: false }
    ];
    return `(async () => {
  closeModal?.();
  const __data = await api.dependenciesState();
  __data.release = { ...( __data.release || {}), version: ${JSON.stringify(manifest.release.version)} };
  __data.preferences = { declined: [], lastSeenRelease: '1.0.0', onboarded: true, dismissedRelease: '' };
  __data.onboarding = { ...( __data.onboarding || {}), pending: false, onboarded: true, items: [] };
  __data.releaseUpdate = {
    changed: true,
    pending: true,
    dismissed: false,
    previousRelease: '1.0.0',
    currentRelease: ${JSON.stringify(manifest.release.version)},
    diffAvailable: true,
    counts: { bundled: 1, download: 2, actionable: 2, removed: 1 },
    items: ${JSON.stringify(items)}
  };
  state.dependencies.onboardingShown = true;
  state.dependencies.releaseShown = false;
  DependencyActions.applyState(__data);
})();`;
  }
  if (mode === 'geometry') {
    const geometry = dep('geometry');
    const target = targetFor('geometry');
    const pinned = {
      version: geometry.pin.version,
      sha256: target.sha256 || '',
      size: target.size || 0,
      url: target.url || '',
      path: '',
      source: geometry.source,
      license: geometry.license
    };
    return `(async () => {
  closeModal?.();
  const __data = await api.dependenciesState();
  const __geo = __data.states.find(item => item.id === 'geometry');
  if (__geo) {
    __geo.state = 'missing';
    __geo.needsAction = false;
    __geo.action = { type: 'install', reason: 'not-installed' };
    __geo.pinned = ${JSON.stringify(pinned)};
    __geo.source = ${JSON.stringify(geometry.source)};
    __geo.license = ${JSON.stringify(geometry.license)};
    __geo.version = ${JSON.stringify(geometry.pin.version)};
    __geo.title = ${JSON.stringify(geometry.title)};
  }
  __data.summary.byId.geometry = __geo;
  state.dependencies.onboardingShown = true;
  state.dependencies.releaseShown = true;
  DependencyActions.applyState(__data);
  DependencyUI.showGeometryConsent({});
})();`;
  }
  if (mode.startsWith('preflight-')) {
    const feature = mode.slice('preflight-'.length);
    const hlae = dep('hlae');
    const ffmpeg = dep('ffmpeg');
    const fraglight = dep('fraglight-engine');
    const pov = dep('pov-hook');
    const helper = dep('recording-helper');
    const geg = dep('gegenschlag-engine');
    const obs = dep('obs');
    const ocrSmall = dep('ocr-small');
    const ocrMedium = dep('ocr-medium');
    const ocrMnn = dep('ocr-mnn');
    const hlaeTarget = targetFor('hlae');
    const ffmpegTarget = targetFor('ffmpeg');
    const baseState = (entry, target, patch) => ({
      id: entry.id,
      title: entry.title,
      kind: entry.kind,
      optional: !!entry.optional,
      delivery: entry.delivery,
      executor: entry.executor,
      version: entry.pin.version,
      pinned: {
        version: entry.pin.version,
        sha256: (target && target.sha256) || '',
        size: (target && target.size) || 0,
        url: (target && target.url) || '',
        path: (target && target.path) || '',
        source: entry.source,
        license: entry.license
      },
      installed: null,
      state: 'ready',
      provenance: 'managed',
      action: null,
      needsAction: false,
      blocked: false,
      blockedReason: '',
      reason: '',
      error: '',
      warnings: [],
      underlyingState: null,
      operation: null,
      probe: { ok: true },
      license: entry.license,
      source: entry.source,
      featureGates: entry.featureGates || [],
      ...patch
    });
    const patches = [];
    if (feature === 'recording') {
      patches.push(
        baseState(fraglight, null, { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', source: 'packaged resources', pinned: { version: fraglight.pin.version, sha256: '', size: 0, url: '', path: 'resources/recording-engine/fraglight-engine.exe', source: fraglight.source, license: fraglight.license }, probe: { ok: true, version: fraglight.pin.version, protocol: 1, features: fraglight.pin.features } }),
        baseState(pov, null, { delivery: 'bundled', executor: 'bundled-verify', provenance: 'bundled', pinned: { version: pov.pin.version, sha256: '', size: 0, url: '', path: 'resources/recording-engine/pov/AfxHookSource2.dll', source: pov.source, license: pov.license }, probe: { ok: true } }),
        baseState(hlae, hlaeTarget, { state: 'missing', provenance: null, action: { type: 'install', reason: 'not-installed' }, needsAction: true, reason: 'not-installed', probe: { ok: false, missingFiles: ['HLAE.exe'] } }),
        baseState(ffmpeg, ffmpegTarget, { state: 'outdated', provenance: 'managed', action: { type: 'update', reason: 'version-mismatch' }, needsAction: true, reason: 'version-mismatch', installed: { version: 'N-130000-g0000000000', path: 'C:\\Users\\Friend\\AppData\\Roaming\\cs2-demolab\\ffmpeg\\bin\\ffmpeg.exe', source: 'managed' }, probe: { ok: true, version: 'N-130000-g0000000000' } }),
        baseState(helper, null, { state: 'missing', provenance: 'bundled', optional: true, delivery: 'bundled', executor: 'bundled-verify', action: { type: 'reinstall-app', reason: 'missing' }, needsAction: false, reason: 'missing', probe: { ok: false, error: 'Recording helper is not present' } })
      );
    } else if (feature === 'economy') {
      patches.push(
        baseState(geg, null, { state: 'incompatible', provenance: 'external', optional: true, delivery: 'external', executor: 'external-probe', action: { type: 'configure-external', reason: 'protocol-mismatch' }, needsAction: true, reason: 'protocol-mismatch', installed: { version: '0.0.9', sha256: '', path: '/home/friend/Gegenschlag/target/release/gegenschlag-engine', source: 'external' }, probe: { ok: true, version: '0.0.9', protocol: 2, features: ['gsi', 'sessions'] } }),
        baseState(obs, null, { state: 'missing', provenance: null, optional: true, action: { type: 'configure-external', reason: 'not-found' }, needsAction: false, reason: 'not-found', probe: { ok: false, error: 'OBS Studio was not found' } }),
        baseState(ocrSmall, null, { state: 'declined', provenance: null, optional: true, action: { type: 'enable', reason: 'user-declined' }, reason: 'user-declined', probe: { ok: false, error: 'OCR model files are not installed' } }),
        baseState(ocrMedium, null, { state: 'missing', provenance: null, optional: true, action: { type: 'configure-external', reason: 'not-found' }, needsAction: false, reason: 'not-found', probe: { ok: false, error: 'OCR model files are not installed' } }),
        baseState(ocrMnn, null, { state: 'missing', provenance: null, optional: true, action: { type: 'configure-external', reason: 'not-found' }, needsAction: false, reason: 'not-found', probe: { ok: false, error: 'MNN is statically linked into vision-enabled Gegenschlag builds' } })
      );
    } else if (feature === 'capture') {
      patches.push(
        baseState(geg, null, { state: 'ready', provenance: 'external', optional: true, delivery: 'external', executor: 'external-probe', action: null, probe: { ok: true, version: geg.pin.version, protocol: 0, features: ['gsi', 'sessions', 'economy-ledger', 'obs-capture'] } }),
        baseState(obs, null, { state: 'missing', provenance: null, optional: true, action: { type: 'configure-external', reason: 'not-found' }, needsAction: false, reason: 'not-found', probe: { ok: false, error: 'OBS Studio was not found in managed or system locations' } })
      );
    }
    return `(async () => {
  DependencyUI.closeActiveDialogs?.();
  closeModal?.();
  const __data = await api.dependenciesState();
  __data.preferences = { declined: [], lastSeenRelease: __data.release.version, onboarded: true, dismissedRelease: __data.release.version };
  __data.onboarding = { ...( __data.onboarding || {}), pending: false, onboarded: true, items: [] };
  __data.releaseUpdate = { ...( __data.releaseUpdate || {}), changed: false, pending: false, dismissed: true };
  const __patches = ${JSON.stringify(patches)};
  for (const patch of __patches) {
    const index = __data.states.findIndex(item => item.id === patch.id);
    if (index >= 0) __data.states[index] = { ...__data.states[index], ...patch };
    else __data.states.push(patch);
    __data.summary.byId[patch.id] = __data.states.find(item => item.id === patch.id);
  }
  if (__data.states.some(item => item.id === 'cs2')) {
    const cs2 = __data.states.find(item => item.id === 'cs2');
    Object.assign(cs2, { state: 'ready', provenance: 'prerequisite', optional: false, delivery: 'prerequisite', executor: 'external-probe', action: null, needsAction: false, reason: '', version: '14160', probe: { ok: true, version: '14160', path: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Counter-Strike Global Offensive' } });
    __data.summary.byId.cs2 = cs2;
  }
  __data.summary.overall = 'attention';
  __data.summary.attentionCount = 2;
  state.dependencies.onboardingShown = true;
  state.dependencies.releaseShown = true;
  DependencyActions.applyState(__data);
  await DependencyPreflight.open(${JSON.stringify(feature)});
})();`;
  }
  return '';
}

const pagesArg = argValue('--pages');
const selectedNames = pagesArg
  ? pagesArg
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
  : DEFAULT_PAGE_NAMES;
const unknown = selectedNames.filter(n => !PAGE_DEFS.some(p => p.name === n));
if (unknown.length) {
  console.error(`Unknown page(s): ${unknown.join(', ')}. Known: ${DEFAULT_PAGE_NAMES.join(', ')}`);
  process.exit(1);
}
const pages = selectedNames.map(n => {
  const def = PAGE_DEFS.find(p => p.name === n);
  if (!economyFixturePath || !n.startsWith('economy')) return def;
  const injection = buildEconomyFixtureEval(path.resolve(economyFixturePath), { includeReplay: n === 'economy-replay' });
  const followUp = (def.eval || '').replace(/^\s*showView\('economy'\);?\s*/, '');
  return {
    ...def,
    eval: `${injection}\n;${followUp}`,
    waitFor: n === 'economy' ? 'state.economyLive && !state.economyLive.loading && !!document.querySelector(".econ-history-card")' : def.waitFor
  };
});

const screenshotsRoot = path.join(root, 'screenshots');
const userDataArg = argValue('--userdata');
const userData = userDataArg ? path.resolve(userDataArg) : path.join(screenshotsRoot, '.userdata');
const runDir = outOverride ? path.resolve(outOverride) : uniqueDir(path.join(screenshotsRoot, timestamp()));
fs.mkdirSync(runDir, { recursive: true });

if (hasFlag('--fresh')) fs.rmSync(userData, { recursive: true, force: true });
fs.mkdirSync(userData, { recursive: true });
if (!hasFlag('--no-prefs-seed')) {
  // Keep the shared screenshot app-data in a deterministic "already onboarded/current release"
  // state so non-dependency pages are not covered by the first-run onboarding dialog.
  const depsDir = path.join(userData, 'dependencies');
  fs.mkdirSync(depsDir, { recursive: true });
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  fs.writeFileSync(
    path.join(depsDir, 'preferences.json'),
    JSON.stringify(
      { schema: 1, declined: [], lastSeenRelease: pkg.version, onboarded: true, dismissedRelease: '' },
      null,
      2
    )
  );
  fs.rmSync(path.join(depsDir, 'manifest-seen.json'), { force: true });
}

const demosDir = path.resolve(argValue('--demos') || process.env.DEMOLAB_DEMO_DIR || path.join(root, 'demos'));
const steamid = argValue('--steamid') || discoverSteamId(demosDir);
const langArg = argValue('--lang');
if (langArg && !['en', 'hu', 'system'].includes(langArg)) {
  console.error(`Invalid --lang: ${langArg}. Expected en, hu or system.`);
  process.exit(1);
}
const language = !langArg || langArg === 'system' ? '' : langArg;
const systemLocale = argValue('--system-locale') || '';
const settings = {
  steamId: steamid,
  language,
  demoFolders: fs.existsSync(demosDir) ? [demosDir] : [],
  autoProcess: { enabled: false, measure: false, notify: false, lastScan: Date.now() },
  downloads: { auto: false },
  updates: { auto: false }
};
fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify(settings, null, 2));

let binary;
if (directMode) {
  const localBinary = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
  binary = fs.existsSync(localBinary) ? localBinary : null;
  if (!binary) {
    try {
      binary = require('electron');
    } catch {
      binary = null;
    }
  }
  if (typeof binary !== 'string' || !fs.existsSync(binary)) {
    console.error('Direct Electron mode needs the local electron devDependency binary.');
    process.exit(1);
  }
} else {
  if (!hasFlag('--no-build')) runBuild(runDir);
  binary = path.join(root, 'dist', 'linux-unpacked', 'cs2-demolab');
  if (!fs.existsSync(binary)) {
    console.error(`Built app not found: ${path.relative(root, binary)}. Run without --no-build or run: pnpm run dist -- --dir`);
    process.exit(1);
  }
}

const plan = { out: runDir, shots: pages };
const planFile = path.join(runDir, 'plan.json');
fs.writeFileSync(planFile, JSON.stringify(plan, null, 2));
const runLog = path.join(runDir, 'run.log');
const out = fs.openSync(runLog, 'w');
const timeoutMs = +(argValue('--timeout') || 120000);
const size = argValue('--size') || '1920x1080';
if (!/^\d+x\d+$/.test(size)) {
  console.error(`Invalid --size: ${size}. Expected WIDTHxHEIGHT, e.g. 1920x1080.`);
  process.exit(1);
}
console.log(`Starting built app headless (${size}) → ${path.relative(root, runDir)}`);
const spawnArgs = [...(directMode ? [root] : []), '--no-sandbox', '--ozone-platform=headless'];
if (process.env.DEMOLAB_SCREENSHOTS_DISPLAY) spawnArgs.push('--disable-gpu');
const child = spawn(binary, spawnArgs, {
  cwd: root,
  env: {
    ...process.env,
    DEMOLAB_USERDATA: userData,
    DEMOLAB_HIDDEN: '1',
    DEMOLAB_SHOTS: planFile,
    DEMOLAB_DELAY: '2500',
    DEMOLAB_SIZE: size,
    ...(systemLocale ? { DEMOLAB_SYSTEM_LOCALE: systemLocale } : {}),
    ELECTRON_ENABLE_LOGGING: '1'
  },
  stdio: ['ignore', out, out]
});
fs.closeSync(out);

const timer = setTimeout(() => {
  console.error(`Timed out after ${timeoutMs} ms; stopping app.`);
  child.kill('SIGTERM');
}, timeoutMs);

child.on('error', err => {
  clearTimeout(timer);
  console.error('Could not start app:', err.message);
  process.exit(1);
});
child.on('close', (code, signal) => {
  clearTimeout(timer);
  const log = fs.existsSync(path.join(userData, 'demolab.log')) ? fs.readFileSync(path.join(userData, 'demolab.log'), 'utf8') : '';
  if (log) fs.writeFileSync(path.join(runDir, 'demolab.log'), log);
  const results = pages.map(p => {
    const file = path.join(runDir, `${p.name}.png`);
    return { name: p.name, file: path.relative(root, file), bytes: fs.existsSync(file) ? fs.statSync(file).size : 0 };
  });
  const missing = results.filter(r => !r.bytes);
  const manifest = {
    timestamp: path.basename(runDir),
    binary: directMode ? 'electron (direct .)' : path.relative(root, binary),
    demosDir: fs.existsSync(demosDir) ? demosDir : null,
    steamid,
    language: language || 'system',
    systemLocale: systemLocale || null,
    pages: results,
    exitCode: code,
    signal: signal || null,
    log: path.relative(root, runLog)
  };
  fs.writeFileSync(path.join(runDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  if (code !== 0 || missing.length) {
    console.error(`Screenshot run failed (exit ${code ?? signal}; missing: ${missing.map(m => m.name).join(', ') || 'none'}).`);
    console.error(`See ${path.relative(root, runLog)}`);
    process.exit(1);
  }
  console.log(`Saved ${results.length} screenshot${results.length === 1 ? '' : 's'} in ${path.relative(root, runDir)}:`);
  for (const r of results) console.log(`  ${r.name}.png (${Math.round(r.bytes / 1024)} KB)`);
});
