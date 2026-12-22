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
  { name: 'aim', eval: "showView('aim')", wait: 1200 },
  { name: 'maps', eval: "showView('maps')", wait: 1200 },
  { name: 'compare', eval: "showView('compare')", wait: 1200 },
  { name: 'clips', eval: "showView('clips')", wait: 1500 },
  { name: 'training', eval: "showView('training')", wait: 1800 },
  { name: 'downloads', eval: "showView('downloads')", wait: 1200 },
  { name: 'settings', eval: "showView('settings')", wait: 1000 },
  { name: 'themes', eval: "showView('themes')", wait: 1500 }
];
const DEFAULT_PAGE_NAMES = PAGE_DEFS.map(p => p.name);
if (hasFlag('--help') || hasFlag('-h')) {
  console.log(`Usage: pnpm run screenshots -- [options]
  --no-build          use existing dist/linux-unpacked instead of rebuilding
  --pages a,b,c       pages to capture (default: ${DEFAULT_PAGE_NAMES.join(', ')})
  --demos <folder>    demo folder (default: project demos/ if present, else DEMOLAB_DEMO_DIR)
  --steamid <id>      SteamID64 to show as the active player (default: most frequent player in demos)
  --fresh             remove screenshots/.userdata before running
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
const settings = {
  steamId: steamid,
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
console.log(`Starting built app headless → ${path.relative(root, runDir)}`);
const child = spawn(binary, ['--no-sandbox', '--ozone-platform=headless'], {
  cwd: root,
  env: {
    ...process.env,
    DEMOLAB_USERDATA: userData,
    DEMOLAB_HIDDEN: '1',
    DEMOLAB_SHOTS: planFile,
    DEMOLAB_DELAY: '2500',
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
