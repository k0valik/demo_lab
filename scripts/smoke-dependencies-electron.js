// Real Electron/Linux validation for the runtime dependency onboarding / manifest-diff UX:
// - headless screenshot runs (Xvfb when no DISPLAY) of onboarding, post-update manifest diff,
//   geometry first-use consent, Dependency Center and the update-pill layout at 1100x680 and
//   1920x1080 (injected renderer fixtures; never downloads or starts network activity);
// - a real fresh-userdata launch asserting the first-run onboarding dialog appears from the real
//   dependency manager state without mutating preferences;
// - a real previous-manifest userdata launch asserting the post-app-update diff dialog appears
//   from the stored seen manifest, again without acknowledging or downloading anything.
//
// Usage: node scripts/smoke-dependencies-electron.js [--out <dir>]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outDir = path.resolve(outIndex >= 0 ? args[outIndex + 1] : path.join(root, 'screenshots', 'dependencies-electron-smoke'));
const electronBinary = (() => {
  const localBinary = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
  if (fs.existsSync(localBinary)) return localBinary;
  try {
    return require('electron');
  } catch {
    return localBinary;
  }
})();

function run(command, commandArgs, { label = command } = {}) {
  const useXvfb = !process.env.DISPLAY;
  const finalCommand = useXvfb ? 'xvfb-run' : command;
  const finalArgs = useXvfb ? ['-a', command, ...commandArgs] : commandArgs;
  const result = spawnSync(finalCommand, finalArgs, {
    cwd: root,
    env: { ...process.env },
    encoding: 'utf8',
    timeout: 180000
  });
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  if (result.error) throw new Error(`${label} could not start: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${label} failed (exit ${result.status}):\n${output.slice(-3000)}`);
  return output;
}

function checkShotRun(dir, expectedPages, label) {
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) throw new Error(`${label}: missing manifest.json`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const names = (manifest.pages || []).map(page => page.name);
  for (const expected of expectedPages) {
    if (!names.includes(expected)) throw new Error(`${label}: missing page ${expected} (got ${names.join(', ')})`);
  }
  for (const page of manifest.pages) {
    if (!page.bytes) throw new Error(`${label}: screenshot ${page.name} is empty`);
  }
  const log = fs.existsSync(path.join(dir, 'run.log')) ? fs.readFileSync(path.join(dir, 'run.log'), 'utf8') : '';
  if (/waitFor timed out/.test(log)) throw new Error(`${label}: a screenshot waitFor timed out:\n${log.slice(-1500)}`);
  if (/\[renderer\].*Error/i.test(log)) throw new Error(`${label}: renderer error logged:\n${log.slice(-1500)}`);
  return { manifest, logFatal: '' };
}

function copyManifest(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = copyManifest(path.join(root, 'vendor', 'runtime-dependencies', 'PIN.json'));
  const summary = {
    ok: true,
    platform: process.platform,
    electron: (() => {
      const r = spawnSync(electronBinary, ['--version'], { encoding: 'utf8' });
      return (r.stdout || '').trim();
    })(),
    screenshots: {},
    realOnboarding: null,
    realReleaseDiff: null
  };
  const fixturePages = [
    'dependencies-onboarding',
    'dependencies-release',
    'dependencies-geometry',
    'dependencies-preflight-recording',
    'dependencies-preflight-economy',
    'dependencies-preflight-capture',
    'dependencies-center',
    'dependencies-center-update-pill'
  ];

  for (const [size, lang] of [
    ['1100x680', 'en'],
    ['1920x1080', 'en'],
    ['2560x1440', 'en'],
    ['1100x680', 'hu']
  ]) {
    const dir = path.join(outDir, `shots-${size}-${lang}`);
    const log = run(
      process.execPath,
      [
        path.join(root, 'scripts', 'screenshots.js'),
        '--direct',
        '--pages',
        fixturePages.join(','),
        '--out',
        dir,
        '--size',
        size,
        '--lang',
        lang
      ],
      { label: `dependency screenshots ${size} ${lang}` }
    );
    fs.writeFileSync(path.join(dir, 'smoke.log'), log);
    const checked = checkShotRun(dir, fixturePages, `screenshots ${size} ${lang}`);
    summary.screenshots[`${size}-${lang}`] = {
      dir: path.relative(root, dir),
      pages: checked.manifest.pages.map(page => page.name),
      manifest: path.relative(root, path.join(dir, 'manifest.json'))
    };
    console.log(`PASS ${size} ${lang} dependency screenshots (${checked.manifest.pages.map(page => page.name).join(', ')})`);
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-dep-smoke-'));
  try {
    // Real first-run onboarding from the real dependency manager state (fresh userdata, no prefs seed).
    const onboardingUserData = path.join(tempRoot, 'onboarding-userdata');
    const onboardingOut = path.join(outDir, 'real-onboarding');
    const onboardingLog = run(
      process.execPath,
      [
        path.join(root, 'scripts', 'screenshots.js'),
        '--direct',
        '--fresh',
        '--no-prefs-seed',
        '--userdata',
        onboardingUserData,
        '--pages',
        'dependencies-onboarding-real',
        '--out',
        onboardingOut,
        '--size',
        '1100x680',
        '--lang',
        'en'
      ],
      { label: 'real onboarding smoke' }
    );
    fs.writeFileSync(path.join(onboardingOut, 'smoke.log'), onboardingLog);
    const onboardingChecked = checkShotRun(onboardingOut, ['dependencies-onboarding-real'], 'real onboarding');
    const prefsFile = path.join(onboardingUserData, 'dependencies', 'preferences.json');
    const prefs = fs.existsSync(prefsFile) ? JSON.parse(fs.readFileSync(prefsFile, 'utf8')) : null;
    if (prefs && prefs.onboarded === true) throw new Error('real onboarding smoke mutated onboarded preference without user action');
    const recordsFile = path.join(onboardingUserData, 'dependencies', 'records.json');
    if (fs.existsSync(recordsFile)) throw new Error('real onboarding smoke unexpectedly installed a dependency');
    summary.realOnboarding = {
      dir: path.relative(root, onboardingOut),
      screenshot: path.relative(root, path.join(onboardingOut, 'dependencies-onboarding-real.png')),
      preferencesUnchanged: true
    };
    console.log('PASS real Electron first-run onboarding dialog (no automatic download or preference mutation)');

    // Real post-update manifest diff from a stored previous seen manifest.
    const releaseUserData = path.join(tempRoot, 'release-userdata');
    const depsDir = path.join(releaseUserData, 'dependencies');
    fs.mkdirSync(depsDir, { recursive: true });
    const previous = JSON.parse(JSON.stringify(manifest));
    previous.release.version = '1.0.0';
    const prevFrag = previous.dependencies.find(dep => dep.id === 'fraglight-engine');
    prevFrag.pin.version = '0.27.0';
    const prevHlae = previous.dependencies.find(dep => dep.id === 'hlae');
    prevHlae.pin.version = 'v2.192.0';
    prevHlae.pin.tag = 'v2.192.0';
    prevHlae.source = 'https://github.com/advancedfx/advancedfx/releases/tag/v2.192.0';
    prevHlae.targets['win32-x64'].url = 'https://github.com/advancedfx/advancedfx/releases/download/v2.192.0/hlae_2_192_0.zip';
    prevHlae.targets['win32-x64'].sha256 = '1'.repeat(64);
    fs.writeFileSync(path.join(depsDir, 'manifest-seen.json'), JSON.stringify({ schema: 1, manifest: previous }, null, 2));
    fs.writeFileSync(
      path.join(depsDir, 'preferences.json'),
      JSON.stringify({ schema: 1, declined: [], lastSeenRelease: '1.0.0', onboarded: true, dismissedRelease: '' }, null, 2)
    );
    const releaseOut = path.join(outDir, 'real-release-diff');
    const releaseLog = run(
      process.execPath,
      [
        path.join(root, 'scripts', 'screenshots.js'),
        '--direct',
        '--no-prefs-seed',
        '--userdata',
        releaseUserData,
        '--pages',
        'dependencies-release-real',
        '--out',
        releaseOut,
        '--size',
        '1920x1080',
        '--lang',
        'en'
      ],
      { label: 'real release diff smoke' }
    );
    fs.writeFileSync(path.join(releaseOut, 'smoke.log'), releaseLog);
    const releaseChecked = checkShotRun(releaseOut, ['dependencies-release-real'], 'real release diff');
    const afterPrefs = JSON.parse(fs.readFileSync(path.join(depsDir, 'preferences.json'), 'utf8'));
    if (afterPrefs.lastSeenRelease !== '1.0.0') throw new Error('real release diff smoke acknowledged the release without user action');
    if (afterPrefs.dismissedRelease) throw new Error('real release diff smoke changed dismissal preference without user action');
    summary.realReleaseDiff = {
      dir: path.relative(root, releaseOut),
      screenshot: path.relative(root, path.join(releaseOut, 'dependencies-release-real.png')),
      previousRelease: '1.0.0',
      currentRelease: manifest.release.version,
      preferencesUnchanged: true
    };
    console.log('PASS real Electron post-update manifest diff dialog (no download/ack without user action)');

    // Real feature preflight from the real dependency manager state (fresh userdata, no fixture
    // injection): opening it must not download or mutate records/preferences.
    const preflightUserData = path.join(tempRoot, 'preflight-userdata');
    const preflightOut = path.join(outDir, 'real-preflight');
    const preflightLog = run(
      process.execPath,
      [
        path.join(root, 'scripts', 'screenshots.js'),
        '--direct',
        '--fresh',
        '--no-prefs-seed',
        '--userdata',
        preflightUserData,
        '--pages',
        'dependencies-preflight-real',
        '--out',
        preflightOut,
        '--size',
        '1100x680',
        '--lang',
        'en'
      ],
      { label: 'real preflight smoke' }
    );
    fs.writeFileSync(path.join(preflightOut, 'smoke.log'), preflightLog);
    const preflightChecked = checkShotRun(preflightOut, ['dependencies-preflight-real'], 'real preflight');
    const preflightPrefsFile = path.join(preflightUserData, 'dependencies', 'preferences.json');
    const preflightPrefs = fs.existsSync(preflightPrefsFile) ? JSON.parse(fs.readFileSync(preflightPrefsFile, 'utf8')) : null;
    if (preflightPrefs && preflightPrefs.onboarded === true) throw new Error('real preflight smoke mutated onboarded preference without user action');
    const preflightRecords = path.join(preflightUserData, 'dependencies', 'records.json');
    if (fs.existsSync(preflightRecords)) throw new Error('real preflight smoke unexpectedly installed a dependency');
    summary.realPreflight = {
      dir: path.relative(root, preflightOut),
      screenshot: path.relative(root, path.join(preflightOut, 'dependencies-preflight-real.png')),
      preferencesUnchanged: true
    };
    console.log('PASS real Electron feature preflight dialog (no automatic download/preference mutation)');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }

  fs.writeFileSync(path.join(outDir, 'evidence.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`Saved dependency Electron smoke evidence in ${path.relative(root, outDir)}`);
}

try {
  main();
} catch (error) {
  console.error('FAIL dependency Electron smoke:', error?.message || error);
  process.exit(1);
}
