#!/usr/bin/env node
// Reproducible offscreen visual review of the DemoLab recording workflow:
// Highlight studio queue, Recording director (queue / presets / custom editor),
// record confirmation + progress modal, and Settings -> Dependencies recording-asset states.
//
// The script drives the real Electron/current source app headless, seeds the queue from
// real local demos, and injects Windows-style dependency state (HLAE/FFmpeg/POV + update
// progress) into the renderer's Dependencies card for the Settings screenshots. It never
// starts recording, never opens CS2, never calls dependency update/check IPC and never
// triggers network activity.
//
// Screenshots are stored in a new timestamped folder under gitignored screenshots/
// (never overwrites/deletes earlier runs), with plan.json, seed.json, run.log and
// manifest.json next to the PNGs. App data/caches live in screenshots/.recording-userdata/
// unless --userdata/--fresh is used.
//
//   node scripts/screenshots-recording.js
//   node scripts/screenshots-recording.js --lang hu --size 1100x680
//   node scripts/screenshots-recording.js --demos /path/to/demos --steamid 7656...
//   node scripts/screenshots-recording.js --pages 02-highlights-queue,director-queue
//   node scripts/screenshots-recording.js --seed scripts/my-visual-seed.json
//   node scripts/screenshots-recording.js --binary dist/linux-unpacked/cs2-demolab
//
// Seed overrides are deep-merged over scripts/screenshots-recording.seed.json. The merged
// seed is written to the run folder as seed.json for reproducibility.
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const screenshotsRoot = path.join(root, 'screenshots');
const defaultSeedPath = path.join(__dirname, 'screenshots-recording.seed.json');
const args = process.argv.slice(2);

function argValue(name) {
  const exact = args.indexOf(name);
  if (exact >= 0) return args[exact + 1] || null;
  const prefix = `${name}=`;
  const inline = args.find(a => a.startsWith(prefix));
  return inline ? inline.slice(prefix.length) : null;
}
const hasFlag = name => args.includes(name);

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

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function displayPath(target) {
  const rel = path.relative(root, target);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : target;
}

function deepMerge(base, extra) {
  if (!isPlainObject(base) || !isPlainObject(extra)) return extra === undefined ? base : extra;
  const out = { ...base };
  for (const [key, value] of Object.entries(extra)) {
    out[key] = isPlainObject(value) && isPlainObject(base[key]) ? deepMerge(base[key], value) : value;
  }
  return out;
}

function loadSeed(seedFile) {
  if (!fs.existsSync(defaultSeedPath)) {
    console.error(`Default seed file not found: ${path.relative(root, defaultSeedPath)}`);
    process.exit(1);
  }
  let seed;
  try {
    seed = JSON.parse(fs.readFileSync(defaultSeedPath, 'utf8'));
  } catch (error) {
    console.error(`Could not parse ${path.relative(root, defaultSeedPath)}: ${error.message}`);
    process.exit(1);
  }
  if (seedFile) {
    const file = path.resolve(root, seedFile);
    if (!fs.existsSync(file)) {
      console.error(`Seed override not found: ${file}`);
      process.exit(1);
    }
    try {
      seed = deepMerge(seed, JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (error) {
      console.error(`Could not parse seed override ${file}: ${error.message}`);
      process.exit(1);
    }
  }
  const hlaeDir = String(seed.hlae?.dir || '').replace(/[\\/]+$/, '');
  const hlaeExe = seed.hlae?.exe || 'HLAE.exe';
  seed.hlae = { ...(seed.hlae || {}), exePath: hlaeDir ? `${hlaeDir}\\${hlaeExe}` : '' };
  return seed;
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

const PRELUDE = `
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  function resetOverlays() {
    if (typeof closeModal === 'function') {
      try { closeModal(); } catch {}
    }
    state.recording = null;
    state.recordStarting = false;
  }
  async function ensureHighlights(timeout = 120000) {
    if (typeof showView === 'function') showView('highlights');
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      if (state.hl && !state.hl.loading && Array.isArray(state.hl.items) && state.hl.items.length > 0) return state.hl.items;
      // Background demo parsing can finish after the first queue request; re-query while waiting.
      if (state.hl && !state.hl.loading) {
        if (typeof loadHighlights === 'function') loadHighlights();
        else if (typeof renderHighlights === 'function') renderHighlights(true);
      }
      await sleep(500);
    }
    throw new Error('No highlights loaded; ensure --demos contains parsed CS2 demos and --steamid belongs to a player in them');
  }
  function seedQueue(seed) {
    const items = state.hl.items || [];
    const picks = [];
    const maps = [...new Set(items.map(it => it.map))];
    for (const mapName of maps) {
      const found = items.find(it => it.map === mapName && !picks.includes(it));
      if (found) picks.push(found);
    }
    for (const it of items) {
      if (picks.length >= 4) break;
      if (!picks.includes(it)) picks.push(it);
    }
    const presets = seed.queue && Array.isArray(seed.queue.presets) && seed.queue.presets.length
      ? seed.queue.presets
      : ['pov-only'];
    picks.forEach((it, index) => {
      const key = RecordingDirector.queueKey(it);
      state.hl.queue.set(key, it);
      state.hl.presetByKey.set(key, presets[index % presets.length]);
    });
    state.hl.defaultPresetId = (seed.queue && seed.queue.defaultPresetId) || presets[0];
    state.hl.queueOpen = true;
    renderHighlights(false);
    return picks.length;
  }
  async function openDirectorCatalog() {
    if (!state.hl.director) RecordingDirector.open();
    const until = Date.now() + 30000;
    while (Date.now() < until) {
      if (state.hl.presetCatalog && !state.hl.presetsLoading) break;
      await sleep(150);
    }
    renderHighlights(false);
  }
  async function seedSettings(seed, withUpdate) {
    resetOverlays();
    if (state.hl && state.hl.director && typeof RecordingDirector !== 'undefined') {
      try { RecordingDirector.close(); } catch {}
    }
    state.env = state.env || {};
    state.env.capabilities = Object.assign({}, state.env.capabilities || {}, { recording: true, platform: 'win32' });
    state.env.hlae = { dir: seed.hlae.dir, installed: true, version: seed.hlae.version };
    state.env.ffmpeg = seed.ffmpeg.path;
    if (state.settings) state.settings.outputDir = seed.outputDir;
    if (typeof DependencyActions !== 'undefined' && typeof api?.dependenciesState === 'function') {
      try {
        const data = await api.dependenciesState();
        const patchState = (id, fields) => {
          if (!Array.isArray(data.states)) return null;
          let entry = data.states.find(item => item.id === id);
          if (!entry) return null;
          Object.assign(entry, fields);
          if (data.summary?.byId) data.summary.byId[id] = entry;
          return entry;
        };
        const hlae = seed.hlae || {};
        const ffmpeg = seed.ffmpeg || {};
        patchState('hlae', {
          state: 'ready',
          provenance: 'managed',
          version: hlae.version || '',
          needsAction: false,
          action: null,
          reason: '',
          installed: { version: hlae.version || '', path: hlae.exePath || hlae.dir || '', source: hlae.source || 'managed' },
          probe: { ok: true, version: hlae.version || '', path: hlae.exePath || hlae.dir || '', source: hlae.source || 'managed' },
          warnings: []
        });
        patchState('ffmpeg', {
          state: 'ready',
          provenance: 'managed',
          version: ffmpeg.version || '',
          needsAction: false,
          action: null,
          reason: '',
          installed: { version: ffmpeg.version || '', path: ffmpeg.path || '', source: ffmpeg.source || 'managed' },
          probe: { ok: true, version: ffmpeg.version || '', path: ffmpeg.path || '', source: ffmpeg.source || 'managed' },
          warnings: []
        });
        if (seed.pov?.available) {
          patchState('pov-hook', {
            state: 'ready',
            provenance: 'bundled',
            needsAction: false,
            action: null,
            reason: '',
            installed: { version: '', path: seed.pov.path || '', source: 'bundled' },
            probe: { ok: true, path: seed.pov.path || '' },
            warnings: []
          });
        }
        if (data.onboarding) data.onboarding.pending = false;
        if (data.releaseUpdate) { data.releaseUpdate.changed = false; data.releaseUpdate.pending = false; }
        if (!state.dependencies || typeof state.dependencies !== 'object') state.dependencies = {};
        state.dependencies.onboardingShown = true;
        state.dependencies.releaseShown = true;
        state.dependencies.open = false;
        if (typeof DependencyActions.applyState === 'function') DependencyActions.applyState(data);
        if (withUpdate && seed.update?.asset) {
          const asset = seed.update.asset;
          const progress = seed.update.progress || {};
          const percent = Number(progress.progress);
          patchState(asset, {
            state: 'updating',
            operation: {
              phase: progress.step || 'downloading',
              progress: Number.isFinite(percent) ? Math.max(0, Math.min(1, percent)) : null,
              step: progress.step || 'download'
            },
            action: { type: 'wait', reason: 'downloading' },
            needsAction: false
          });
          if (data.summary) data.summary.overall = 'updating';
          if (typeof DependencyActions.applyState === 'function') DependencyActions.applyState(data);
          for (const line of Array.isArray(seed.update.log) ? seed.update.log : []) {
            if (typeof DependencyActions.handleEvent === 'function') {
              DependencyActions.handleEvent({ type: 'log', ids: [asset], asset, message: line });
            }
          }
        }
      } catch {}
    }
    showView('settings');
    renderSettings();
  }
  function scrollSettingsCard(matchText) {
    const card = [...document.querySelectorAll('#view-settings .card')].find(el => el.textContent.includes(matchText));
    if (card) card.scrollIntoView({ block: 'start' });
    return Boolean(card);
  }
`;

function asyncEval(body) {
  return `(async () => {${PRELUDE}\n${body}\n})()`;
}

const PAGE_DEFS = [
  {
    name: '01-highlights-loaded',
    alias: 'highlights-loaded',
    timeout: 135000,
    wait: 800,
    eval: () => asyncEval('await ensureHighlights();'),
    waitFor: () => "state.hl && !state.hl.loading && Array.isArray(state.hl.items) && state.hl.items.length > 0 && !!document.querySelector('.hl-card')"
  },
  {
    name: '02-highlights-queue',
    alias: 'highlights-queue',
    timeout: 135000,
    wait: 1000,
    eval: seed => asyncEval(`await ensureHighlights(); resetOverlays(); seedQueue(${JSON.stringify(seed)});`),
    waitFor: () =>
      "state.hl && state.hl.queue.size > 0 && state.hl.queueOpen && !!document.querySelector('.hl-queue-list[open]') && document.querySelectorAll('.hl-queue-row').length === state.hl.queue.size"
  },
  {
    name: '03-director-queue',
    alias: 'director-queue',
    timeout: 135000,
    wait: 1200,
    eval: seed =>
      asyncEval(`await ensureHighlights(); resetOverlays(); seedQueue(${JSON.stringify(seed)}); await openDirectorCatalog();`),
    waitFor: () =>
      "state.hl && state.hl.director && state.hl.presetCatalog && !state.hl.presetsLoading && !!document.querySelector('.director-page') && document.querySelectorAll('.director-queue-row').length > 0 && document.querySelectorAll('.director-queue-row').length === state.hl.queue.size"
  },
  {
    name: '04-director-presets',
    alias: 'director-presets',
    timeout: 135000,
    wait: 1000,
    eval: seed =>
      asyncEval(`await ensureHighlights(); resetOverlays(); seedQueue(${JSON.stringify(seed)}); await openDirectorCatalog();
        const el = document.querySelector('.director-library-panel');
        if (el) el.scrollIntoView({ block: 'start' });`),
    waitFor: () => "document.querySelectorAll('.director-preset-card').length > 0"
  },
  {
    name: '05-director-editor',
    alias: 'director-editor',
    timeout: 135000,
    wait: 1200,
    eval: seed =>
      asyncEval(`await ensureHighlights(); resetOverlays(); seedQueue(${JSON.stringify(seed)}); await openDirectorCatalog();
        RecordingDirector.startCreate();
        state.hl.directorEditing = ${JSON.stringify(seed.customPreset || {})};
        renderHighlights(false);
        await sleep(100);
        const el = document.querySelector('.director-editor');
        if (el) el.scrollIntoView({ block: 'start' });`),
    waitFor: () => "!!document.querySelector('.director-editor') && !!document.querySelector('.director-camera-section')"
  },
  {
    name: '06-record-confirm',
    alias: 'record-confirm',
    timeout: 135000,
    wait: 1000,
    eval: seed =>
      asyncEval(`await ensureHighlights(); resetOverlays(); seedQueue(${JSON.stringify(seed)});
        if (state.hl.director) RecordingDirector.close();
        renderHighlights(false);
        state.env = state.env || {};
        state.env.capabilities = Object.assign({}, state.env.capabilities || {}, { recording: true, platform: 'win32' });
        hlRecordQueue();`),
    waitFor: () => "!document.getElementById('overlay').classList.contains('hidden') && !!document.querySelector('#overlay h2')"
  },
  {
    name: '07-record-progress',
    alias: 'record-progress',
    timeout: 135000,
    wait: 1000,
    eval: seed => {
      const preview = seed.progressPreview || {};
      const step = JSON.stringify(preview.step || 'Recording clip 2 / 4');
      const progress = Number.isFinite(Number(preview.progress)) ? Number(preview.progress) : 0.42;
      const logs = Array.isArray(preview.logs) ? preview.logs : [];
      return asyncEval(`await ensureHighlights(); resetOverlays(); seedQueue(${JSON.stringify(seed)});
        if (state.hl.director) RecordingDirector.close();
        renderHighlights(false);
        renderRecording({ state: 'running', step: ${step}, progress: ${progress} });
        for (const line of ${JSON.stringify(logs)}) renderRecording({ log: line });`);
    },
    waitFor: () => "!document.getElementById('overlay').classList.contains('hidden') && !!document.querySelector('#overlay .progress')"
  },
  {
    name: '08-settings-recording',
    alias: 'settings-recording',
    timeout: 30000,
    wait: 1200,
    eval: seed => asyncEval(`await seedSettings(${JSON.stringify(seed)}, false); scrollSettingsCard(${JSON.stringify(seed.hlae.dir)});`),
    waitFor: seed =>
      `state.view === 'settings' && !!document.querySelector('#settingsDependenciesCard') && document.querySelector('#settingsDependenciesCard').textContent.includes(${JSON.stringify(seed.hlae.dir)})`
  },
  {
    name: '09-settings-output',
    alias: 'settings-output',
    timeout: 30000,
    wait: 1000,
    eval: seed => asyncEval(`await seedSettings(${JSON.stringify(seed)}, false); scrollSettingsCard(${JSON.stringify(seed.ffmpeg.path)});`),
    waitFor: seed =>
      `state.view === 'settings' && !!document.querySelector('#settingsDependenciesCard') && document.querySelector('#settingsDependenciesCard').textContent.includes(${JSON.stringify(seed.ffmpeg.path)})`
  },
  {
    name: '10-settings-update-progress',
    alias: 'settings-update-progress',
    timeout: 30000,
    wait: 1000,
    eval: seed => asyncEval(`await seedSettings(${JSON.stringify(seed)}, true); scrollSettingsCard(${JSON.stringify(seed.hlae.dir)});`),
    waitFor: seed =>
      `state.view === 'settings' && !!document.querySelector('#settingsDependenciesCard .dep-progress') && document.querySelector('#settingsDependenciesCard').textContent.includes(${JSON.stringify(seed.hlae.dir)})`
  }
];

function usage() {
  console.log(`Usage: node scripts/screenshots-recording.js [options]

Captures a reproducible offscreen visual review of the recording workflow (Highlights queue,
Recording director, record confirm/progress, Settings Dependencies recording-asset states).
Never starts recording, CS2/HLAE or network calls; asset/status/progress states are seeded.

Options:
  --demos <folder>       demo folder (default: DEMOLAB_DEMO_DIR or project demos/)
  --steamid <id>         SteamID64 of the active player (default: most frequent player in demos)
  --lang <en|hu|system>  interface language (default: en)
  --system-locale <loc>  simulated OS locale for --lang system (e.g. hu-HU)
  --size <WxH>           window content size (default: 1600x1000)
  --pages a,b,c          pages to capture (default: all). Short aliases are accepted:
                         ${PAGE_DEFS.map(p => p.alias).join(', ')}
  --out <folder>         explicit output folder (default: screenshots/<timestamp>);
                         an existing folder is never overwritten (a -2/-3 suffix is used)
  --seed <file.json>     JSON deep-merged over scripts/screenshots-recording.seed.json
  --userdata <folder>    app userdata cache (default: screenshots/.recording-userdata)
  --fresh                clear the userdata cache before running
  --binary <path>        run a built app binary instead of the source Electron binary
  --timeout <ms>         app timeout (default: 180000)
  --help, -h             show this help

Outputs per run: <page>.png files, plan.json, seed.json, run.log, demolab.log and manifest.json.
`);
}

if (hasFlag('--help') || hasFlag('-h')) {
  usage();
  process.exit(0);
}

const demosDir = path.resolve(argValue('--demos') || process.env.DEMOLAB_DEMO_DIR || path.join(root, 'demos'));
if (!fs.existsSync(demosDir)) {
  console.error(`Demo folder not found: ${demosDir}. Put local CS2 demos there or pass --demos <folder>.`);
  process.exit(1);
}
const demoFiles = fs.readdirSync(demosDir).filter(f => /\.dem$/i.test(f));
if (!demoFiles.length) {
  console.error(`No .dem files found in ${demosDir}. Local demos are required for the highlights/queue/director pages.`);
  process.exit(1);
}

const steamid = argValue('--steamid') || discoverSteamId(demosDir);
if (!steamid) {
  console.error('Could not discover a SteamID64 from the demos; pass --steamid <7656...>.');
  process.exit(1);
}

const langArg = argValue('--lang') || 'en';
if (!['en', 'hu', 'system'].includes(langArg)) {
  console.error(`Invalid --lang: ${langArg}. Expected en, hu or system.`);
  process.exit(1);
}
const language = langArg === 'system' ? '' : langArg;
const systemLocale = argValue('--system-locale') || '';
const size = argValue('--size') || '1600x1000';
if (!/^\d+x\d+$/.test(size)) {
  console.error(`Invalid --size: ${size}. Expected WIDTHxHEIGHT, e.g. 1600x1000.`);
  process.exit(1);
}
const timeoutMs = +(argValue('--timeout') || 180000);
if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
  console.error(`Invalid --timeout: ${argValue('--timeout')}`);
  process.exit(1);
}

const pagesArg = argValue('--pages');
let selected;
if (!pagesArg || pagesArg === 'all') {
  selected = PAGE_DEFS;
} else {
  const requested = pagesArg
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  selected = [];
  const unknown = [];
  for (const name of requested) {
    const def = PAGE_DEFS.find(p => p.name === name || p.alias === name);
    if (!def) {
      unknown.push(name);
      continue;
    }
    if (!selected.includes(def)) selected.push(def);
  }
  if (unknown.length) {
    console.error(
      `Unknown page(s): ${unknown.join(', ')}. Known: ${PAGE_DEFS.map(p => `${p.name} (${p.alias})`).join(', ')}`
    );
    process.exit(1);
  }
  if (!selected.length) {
    console.error('No pages selected.');
    process.exit(1);
  }
}

const seedFile = argValue('--seed');
const seed = loadSeed(seedFile);
const outArg = argValue('--out');
const runDir = outArg
  ? uniqueDir(path.resolve(root, outArg))
  : uniqueDir(path.join(screenshotsRoot, timestamp()));
fs.mkdirSync(runDir, { recursive: true });

const userData = argValue('--userdata')
  ? path.resolve(root, argValue('--userdata'))
  : path.join(screenshotsRoot, '.recording-userdata');
if (hasFlag('--fresh')) fs.rmSync(userData, { recursive: true, force: true });
fs.mkdirSync(userData, { recursive: true });
fs.writeFileSync(
  path.join(userData, 'settings.json'),
  JSON.stringify(
    {
      steamId: steamid,
      language,
      demoFolders: [demosDir],
      autoProcess: { enabled: false, measure: false, notify: false, lastScan: 0 },
      downloads: { auto: false },
      updates: { auto: false }
    },
    null,
    2
  )
);
// Keep recording screenshots deterministic: suppress the first-run dependency onboarding dialog.
fs.mkdirSync(path.join(userData, 'dependencies'), { recursive: true });
const pkgVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
fs.writeFileSync(
  path.join(userData, 'dependencies', 'preferences.json'),
  JSON.stringify({ schema: 1, declined: [], lastSeenRelease: pkgVersion, onboarded: true, dismissedRelease: '' }, null, 2)
);
fs.rmSync(path.join(userData, 'dependencies', 'manifest-seen.json'), { force: true });

let command;
let commandArgs;
let binaryMode;
const customBinary = argValue('--binary');
if (customBinary) {
  command = path.resolve(root, customBinary);
  if (!fs.existsSync(command)) {
    console.error(`Built app binary not found: ${command}`);
    process.exit(1);
  }
  commandArgs = [];
  binaryMode = 'custom-binary';
} else {
  let electronPath = null;
  const directElectron = path.join(
    root,
    'node_modules',
    'electron',
    'dist',
    process.platform === 'win32' ? 'electron.exe' : 'electron'
  );
  if (fs.existsSync(directElectron)) {
    electronPath = directElectron;
  } else {
    try {
      electronPath = require('electron');
    } catch {
      electronPath = null;
    }
  }
  if (typeof electronPath !== 'string') electronPath = directElectron;
  command = electronPath;
  if (!fs.existsSync(command)) {
    console.error(`Electron binary not found: ${command}. Install dependencies or pass --binary <path>.`);
    process.exit(1);
  }
  commandArgs = [root];
  binaryMode = 'source-electron';
}

const plan = {
  out: runDir,
  shots: selected.map(def => ({
    name: def.name,
    eval: def.eval(seed),
    waitFor: def.waitFor(seed),
    timeout: def.timeout,
    wait: def.wait
  }))
};
const planFile = path.join(runDir, 'plan.json');
fs.writeFileSync(planFile, JSON.stringify(plan, null, 2));
fs.writeFileSync(path.join(runDir, 'seed.json'), JSON.stringify(seed, null, 2));

const runLog = path.join(runDir, 'run.log');
const logFd = fs.openSync(runLog, 'w');
const launchArgs = [
  ...commandArgs,
  '--no-sandbox',
  ...(process.platform === 'linux' ? ['--ozone-platform=headless'] : [])
];
console.log(`Capturing ${selected.length} recording visual-review page(s) headless (${size}) → ${displayPath(runDir)}`);
const child = spawn(command, launchArgs, {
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
  stdio: ['ignore', logFd, logFd]
});
fs.closeSync(logFd);

let timedOut = false;
const timer = setTimeout(() => {
  timedOut = true;
  console.error(`Timed out after ${timeoutMs} ms; stopping app.`);
  child.kill('SIGTERM');
}, timeoutMs);

function finish(code, signal, errorMessage = null) {
  clearTimeout(timer);
  const demolabLog = path.join(userData, 'demolab.log');
  if (fs.existsSync(demolabLog)) fs.copyFileSync(demolabLog, path.join(runDir, 'demolab.log'));
  const text = fs.existsSync(runLog) ? fs.readFileSync(runLog, 'utf8') : '';
  const pageNames = selected.map(p => p.name);
  const pageErrorLines = text
    .split(/\r?\n/)
    .filter(line => {
      if (!line.startsWith('[')) return false;
      if (line.startsWith('[renderer]')) return false;
      if (line.startsWith('[eval]')) return true;
      return pageNames.some(name => line.startsWith(`[${name}]`));
    });
  const results = selected.map(p => {
    const file = path.join(runDir, `${p.name}.png`);
    return {
      name: p.name,
      alias: p.alias,
      file: displayPath(file),
      bytes: fs.existsSync(file) ? fs.statSync(file).size : 0
    };
  });
  const missing = results.filter(r => !r.bytes);
  const manifest = {
    timestamp: path.basename(runDir),
    kind: 'recording-visual-review',
    script: 'scripts/screenshots-recording.js',
    binary: displayPath(command),
    binaryMode,
    demosDir,
    steamid,
    language: language || 'system',
    systemLocale: systemLocale || null,
    size,
    seedFile: seedFile ? path.resolve(root, seedFile) : displayPath(defaultSeedPath),
    pages: results,
    exitCode: code,
    signal: signal || null,
    timedOut,
    error: errorMessage || (timedOut ? `timeout after ${timeoutMs}ms` : null),
    log: displayPath(runLog)
  };
  fs.writeFileSync(path.join(runDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  if (errorMessage || timedOut || code !== 0 || missing.length || pageErrorLines.length) {
    console.error(`Screenshot run failed (exit ${code ?? signal ?? 'none'}; missing: ${missing.map(m => m.name).join(', ') || 'none'}).`);
    if (errorMessage) console.error(errorMessage);
    for (const line of pageErrorLines) console.error(line);
    console.error(`Saved logs in ${displayPath(runDir)}`);
    process.exit(1);
  }
  console.log(`Saved ${results.length} screenshot${results.length === 1 ? '' : 's'} in ${displayPath(runDir)}:`);
  for (const r of results) console.log(`  ${r.name}.png (${Math.round(r.bytes / 1024)} KB)`);
}

child.on('error', error => finish(null, null, `Could not start app: ${error.message}`));
child.on('close', (code, signal) => finish(code, signal));
