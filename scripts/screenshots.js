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
    eval: "showView('highlights'); if (state.hl) { state.hl.queue.clear(); state.hl.queueOpen = false; Object.assign(state.hl, { demo: null, maps: new Set(), bannedMaps: new Set(), q: '', weapons: new Set(), stars: 0, tags: new Set(), side: 'all', hsOnly: false, notClipped: false, sort: 'score' }); } const hlStackPoll = setInterval(() => { const cards = [...document.querySelectorAll('.hl-match-card:not(.hl-match-all)')]; if (!state.hl?.matches || !cards.length) return; if (!state.hl.demo) { (cards[1] || cards[0]).click(); return; } const btn = document.querySelector('.hl-stack-suggest'); if (btn) { clearInterval(hlStackPoll); btn.click(); } }, 250)",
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
    eval: "openDemo(state.demos[0], undefined, 'aim')",
    waitFor: "!state.analyzing && state.analysis && state.tab === 'aim' && state.aimRes?.id === state.demo?.id",
    timeout: 60000,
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
  --pages a,b,c       pages to capture (default: ${DEFAULT_PAGE_NAMES.join(', ')}; extras: ${PAGE_DEFS.map(p => p.name)
    .filter(n => !DEFAULT_PAGE_NAMES.includes(n))
    .join(', ')})
  --demos <folder>    demo folder (default: project demos/ if present, else DEMOLAB_DEMO_DIR)
  --steamid <id>      SteamID64 to show as the active player (default: most frequent player in demos)
  --lang <en|hu|system> interface language (default: system; system locale is en-US unless --system-locale is set)
  --system-locale <locale> simulate the OS locale for first-run language detection (e.g. hu-HU)
  --fresh             remove screenshots/.userdata before running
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
const pages = selectedNames.map(n => PAGE_DEFS.find(p => p.name === n));

const screenshotsRoot = path.join(root, 'screenshots');
const userData = path.join(screenshotsRoot, '.userdata');
const runDir = uniqueDir(path.join(screenshotsRoot, timestamp()));
fs.mkdirSync(runDir, { recursive: true });

if (hasFlag('--fresh')) fs.rmSync(userData, { recursive: true, force: true });
fs.mkdirSync(userData, { recursive: true });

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

if (!hasFlag('--no-build')) runBuild(runDir);
const binary = path.join(root, 'dist', 'linux-unpacked', 'cs2-demolab');
if (!fs.existsSync(binary)) {
  console.error(`Built app not found: ${path.relative(root, binary)}. Run without --no-build or run: pnpm run dist -- --dir`);
  process.exit(1);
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
const child = spawn(binary, ['--no-sandbox', '--ozone-platform=headless'], {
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
    binary: path.relative(root, binary),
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
