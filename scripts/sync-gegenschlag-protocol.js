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

function parseArgs(argv) {
  const out = { check: false, engine: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--check') out.check = true;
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

function checkMode(engineDir) {
  const plan = sourcePlan(engineDir);
  const drift = [];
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
  if (drift.length) {
    console.error(`Gegenschlag fixture mirror drift (${engineDir}):`);
    for (const line of drift) console.error(`  - ${line}`);
    console.error('Run: node scripts/sync-gegenschlag-protocol.js');
    return 1;
  }
  console.log(`Gegenschlag fixture mirror is in sync with ${engineDir}.`);
  return 0;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const engineDir = resolveEngineRepo(args.engine);
  if (!engineDir) {
    if (args.check) {
      console.log('Gegenschlag engine repo not available; mirror check skipped (checked-in mirror still used by tests).');
      return 0;
    }
    console.error('Gegenschlag engine repo not found. Use --engine <path>, GEGENSCHLAG_REPO, or sibling ../Gegenschlag.');
    return 1;
  }
  return args.check ? checkMode(engineDir) : syncMode(engineDir);
}

if (require.main === module) process.exit(main());

module.exports = { resolveEngineRepo, sourcePlan, mirrorPath, listFiles, MIRROR_PROTOCOL, MIRROR_GSI, MIRROR_PARITY };
