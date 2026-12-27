// Mirrors the Gegenschlag engine's protocol/GSI fixtures and protocol docs into DemoLab tests so
// the fake engine, shaper and UI contract tests can run without the sibling engine repo (CI) and
// drift is caught locally when the sibling repo is available.
//
//   node scripts/sync-gegenschlag-protocol.js            # copy sibling fixtures/docs into the mirror
//   node scripts/sync-gegenschlag-protocol.js --check    # fail if the mirror differs from the sibling
//   node scripts/sync-gegenschlag-protocol.js --engine /path/to/Gegenschlag
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const MIRROR_PROTOCOL = path.join(root, 'tests', 'fixtures', 'gegenschlag-protocol');
const MIRROR_GSI = path.join(root, 'tests', 'fixtures', 'gegenschlag-gsi');
const MIRROR_PARITY = path.join(root, 'tests', 'fixtures', 'gegenschlag-parity');
const PIN_FILE = path.join(root, 'vendor', 'gegenschlag', 'PIN.json');

function parseArgs(argv) {
  const out = { check: false, engine: null, require: false, allowPinMismatch: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--check') out.check = true;
    else if (arg === '--require') out.require = true;
    else if (arg === '--allow-pin-mismatch') out.allowPinMismatch = true;
    else if (arg === '--engine') out.engine = argv[++i];
    else if (arg.startsWith('--engine=')) out.engine = arg.slice('--engine='.length);
  }
  return out;
}

function resolveEngineRepo(explicit) {
  const candidates = [];
  if (explicit) candidates.push(explicit);
  if (process.env.GEGENSCHLAG_REPO) candidates.push(process.env.GEGENSCHLAG_REPO);
  candidates.push(path.join(root, '..', 'Gegenschlag'));
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(path.join(candidate, 'fixtures', 'protocol'))) return path.resolve(candidate);
  }
  return null;
}

function listFiles(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full, base));
    else if (entry.isFile()) out.push(path.relative(base, full).replace(/\\/g, '/'));
  }
  return out;
}

// Map of mirror-relative file paths -> source file paths in the engine repo.
function sourcePlan(engineDir) {
  const plan = new Map();
  for (const file of listFiles(path.join(engineDir, 'fixtures', 'protocol'))) {
    const target = file === 'README.md' ? 'README.md' : file;
    plan.set(target, path.join(engineDir, 'fixtures', 'protocol', file));
  }
  for (const file of listFiles(path.join(engineDir, 'fixtures', 'gsi'))) {
    plan.set(`gsi/${file}`, path.join(engineDir, 'fixtures', 'gsi', file));
  }
  for (const file of listFiles(path.join(engineDir, 'fixtures', 'parity'))) {
    plan.set(`parity/${file}`, path.join(engineDir, 'fixtures', 'parity', file));
  }
  for (const [name, rel] of [
    ['protocol.md', 'docs/protocol.md'],
    ['rules.md', 'docs/rules.md']
  ]) {
    const source = path.join(engineDir, rel);
    if (fs.existsSync(source)) plan.set(name, source);
  }
  return plan;
}

function mirrorPath(relative) {
  if (relative.startsWith('gsi/')) return path.join(MIRROR_GSI, relative.slice(4));
  if (relative.startsWith('parity/')) return path.join(MIRROR_PARITY, relative.slice(7));
  return path.join(MIRROR_PROTOCOL, relative);
}

function loadPin() {
  if (!fs.existsSync(PIN_FILE)) return null;
  return JSON.parse(fs.readFileSync(PIN_FILE, 'utf8'));
}

function mirrorFiles() {
  return [
    ...listFiles(MIRROR_PROTOCOL),
    ...listFiles(MIRROR_GSI).map(file => `gsi/${file}`),
    ...listFiles(MIRROR_PARITY).map(file => `parity/${file}`)
  ].sort();
}

function syncMode(engineDir) {
  const plan = sourcePlan(engineDir);
  let copied = 0;
  for (const [relative, source] of plan) {
    const target = mirrorPath(relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const bytes = fs.readFileSync(source);
    const before = fs.existsSync(target) ? fs.readFileSync(target) : null;
    if (!before || !before.equals(bytes)) {
      fs.writeFileSync(target, bytes);
      copied += 1;
    }
  }
  // Remove stale mirrored protocol/gsi fixture files that no longer exist in the engine repo.
  const wantedProtocol = new Set([...plan.keys()].filter(key => !key.startsWith('gsi/') && !key.startsWith('parity/')));
  const wantedGsi = new Set([...plan.keys()].filter(key => key.startsWith('gsi/')).map(key => key.slice(4)));
  const wantedParity = new Set([...plan.keys()].filter(key => key.startsWith('parity/')).map(key => key.slice(7)));
  const removed = [];
  for (const [dir, wanted, prefix] of [
    [MIRROR_PROTOCOL, wantedProtocol, ''],
    [MIRROR_GSI, wantedGsi, 'gsi/'],
    [MIRROR_PARITY, wantedParity, 'parity/']
  ]) {
    for (const file of listFiles(dir)) {
      if (!wanted.has(file)) {
        fs.rmSync(path.join(dir, file), { force: true });
        removed.push(`${prefix}${file}`);
      }
    }
  }
  const commit = engineCommit(engineDir);
  fs.writeFileSync(
    path.join(MIRROR_PROTOCOL, 'SYNC.json'),
    `${JSON.stringify(
      {
        note: 'Mirrored from Gegenschlag by scripts/sync-gegenschlag-protocol.js; do not edit by hand.',
        engineCommit: commit,
        files: [...plan.keys(), 'SYNC.json'].sort()
      },
      null,
      2
    )}\n`
  );
  console.log(
    `Synced ${plan.size} fixture/doc file(s) from ${engineDir}${commit ? ` @ ${commit.slice(0, 7)}` : ''} (${copied} changed, ${removed.length} removed).`
  );
  return 0;
}

function engineCommit(engineDir) {
  try {
    const { execFileSync } = require('child_process');
    return execFileSync('git', ['-C', engineDir, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function checkMirrorOffline() {
  const drift = [];
  const pin = loadPin();
  const syncPath = path.join(MIRROR_PROTOCOL, 'SYNC.json');
  if (!pin) return { drift: ['vendor/gegenschlag/PIN.json is missing'], pin: null, sync: null };
  if (!fs.existsSync(syncPath)) return { drift: ['mirror SYNC.json is missing'], pin, sync: null };
  let sync;
  try {
    sync = JSON.parse(fs.readFileSync(syncPath, 'utf8'));
  } catch (error) {
    return { drift: [`mirror SYNC.json is unreadable: ${error.message}`], pin, sync: null };
  }
  if (sync.engineCommit !== pin.commit) drift.push(`SYNC.json engineCommit ${sync.engineCommit} != pin commit ${pin.commit}`);
  const actual = mirrorFiles();
  const expected = Array.isArray(sync.files) ? [...sync.files].sort() : [];
  for (const file of expected) if (!actual.includes(file)) drift.push(`missing mirror file ${file}`);
  for (const file of actual) if (!expected.includes(file)) drift.push(`unlisted mirror file ${file}`);
  if (!actual.includes('SYNC.json')) drift.push('missing SYNC.json');
  return { drift, pin, sync };
}

function checkMode(engineDir, { allowPinMismatch = false } = {}) {
  const plan = sourcePlan(engineDir);
  const drift = [];
  const head = engineCommit(engineDir);
  const pin = loadPin();
  if (pin && head !== pin.commit && !allowPinMismatch) {
    drift.push(`engine checkout ${engineDir} is at ${head}, expected pinned commit ${pin.commit}`);
  }
  for (const [relative, source] of plan) {
    const target = mirrorPath(relative);
    const expected = fs.readFileSync(source);
    if (!fs.existsSync(target)) drift.push(`missing mirror ${relative}`);
    else if (!fs.readFileSync(target).equals(expected)) drift.push(`changed in engine ${relative}`);
  }
  const mirrorProtocol = new Set(listFiles(MIRROR_PROTOCOL).filter(file => file !== 'SYNC.json'));
  const mirrorGsi = new Set(listFiles(MIRROR_GSI));
  const mirrorParity = new Set(listFiles(MIRROR_PARITY));
  for (const relative of plan.keys()) {
    if (relative.startsWith('gsi/')) mirrorGsi.delete(relative.slice(4));
    else if (relative.startsWith('parity/')) mirrorParity.delete(relative.slice(7));
    else mirrorProtocol.delete(relative);
  }
  for (const stale of mirrorProtocol) drift.push(`stale mirror ${stale}`);
  for (const stale of mirrorGsi) drift.push(`stale mirror gsi/${stale}`);
  for (const stale of mirrorParity) drift.push(`stale mirror parity/${stale}`);
  const syncPath = path.join(MIRROR_PROTOCOL, 'SYNC.json');
  let sync = null;
  if (!fs.existsSync(syncPath)) drift.push('mirror SYNC.json is missing');
  else {
    try {
      sync = JSON.parse(fs.readFileSync(syncPath, 'utf8'));
    } catch (error) {
      drift.push(`mirror SYNC.json is unreadable: ${error.message}`);
    }
  }
  if (sync) {
    if (sync.engineCommit !== head && !allowPinMismatch) drift.push(`SYNC.json engineCommit ${sync.engineCommit} != engine HEAD ${head}`);
    if (pin && sync.engineCommit !== pin.commit) drift.push(`SYNC.json engineCommit ${sync.engineCommit} != pin commit ${pin.commit}`);
    const actual = mirrorFiles();
    const expected = Array.isArray(sync.files) ? [...sync.files].sort() : [];
    for (const file of expected) if (!actual.includes(file)) drift.push(`missing mirror file ${file}`);
    for (const file of actual) if (!expected.includes(file)) drift.push(`unlisted mirror file ${file}`);
  }
  if (drift.length) {
    console.error(`Gegenschlag fixture mirror drift (${engineDir}):`);
    for (const line of drift) console.error(`  - ${line}`);
    console.error('Run: node scripts/sync-gegenschlag-protocol.js');
    return 1;
  }
  console.log(`Gegenschlag fixture mirror is in sync with ${engineDir}${pin ? ` @ pinned ${pin.commit.slice(0, 8)}` : ''}.`);
  return 0;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const engineDir = resolveEngineRepo(args.engine);
  if (!engineDir) {
    if (args.engine) {
      console.error(`Gegenschlag engine repo not found at ${args.engine}.`);
      return 1;
    }
    if (args.require) {
      console.error('Gegenschlag engine repo is required (--require) but was not found. Use --engine <path> or GEGENSCHLAG_REPO.');
      return 1;
    }
    if (args.check) {
      const offline = checkMirrorOffline();
      if (!offline.pin) {
        console.log('Gegenschlag engine repo and pin not available; mirror check skipped.');
        return 0;
      }
      if (offline.drift.length) {
        console.error('Gegenschlag mirror offline check failed:');
        for (const line of offline.drift) console.error(`  - ${line}`);
        return 1;
      }
      console.log(`Gegenschlag mirror is in sync with pin ${offline.pin.commit.slice(0, 8)} (offline check; engine checkout not present).`);
      return 0;
    }
    console.error('Gegenschlag engine repo not found. Use --engine <path>, GEGENSCHLAG_REPO, or sibling ../Gegenschlag.');
    return 1;
  }
  const pin = loadPin();
  if (pin && engineCommit(engineDir) !== pin.commit && !args.allowPinMismatch) {
    if (args.check) return checkMode(engineDir, { allowPinMismatch: false });
    console.error(
      `Gegenschlag checkout ${engineDir} is at ${engineCommit(engineDir)}, expected pinned commit ${pin.commit}. Check out the pin or pass --allow-pin-mismatch.`
    );
    return 1;
  }
  return args.check ? checkMode(engineDir, { allowPinMismatch: args.allowPinMismatch }) : syncMode(engineDir);
}

if (require.main === module) process.exit(main());

module.exports = {
  resolveEngineRepo,
  sourcePlan,
  mirrorPath,
  mirrorFiles,
  listFiles,
  loadPin,
  checkMirrorOffline,
  checkMode,
  MIRROR_PROTOCOL,
  MIRROR_GSI,
  MIRROR_PARITY
};
