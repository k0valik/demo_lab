// Real Electron/Linux Slice-2 economy validation:
// - runs the existing screenshot harness in direct-Electron mode against the checked-in slice-2
//   protocol fixture at 1100x680 and 1920x1080 (top, round history/suggestions, replay views);
// - runs the real compact pop-out BrowserWindow smoke (always-on-top, bounds persistence, pin).
//
// Usage: node scripts/smoke-economy-electron.js [--out <dir>]
// The script wraps Electron commands with xvfb-run when no DISPLAY is available.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outDir = path.resolve(outIndex >= 0 ? args[outIndex + 1] : path.join(root, 'screenshots', 'economy-electron-smoke'));
const fixture = path.join(root, 'tests', 'fixtures', 'gegenschlag-protocol', 'slice2.jsonl');
const electronBinary = (() => {
  const localBinary = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
  if (fs.existsSync(localBinary)) return localBinary;
  try {
    return require('electron');
  } catch {
    return localBinary;
  }
})();

function run(command, commandArgs, { env = {}, label = command } = {}) {
  const useXvfb = !process.env.DISPLAY;
  const finalCommand = useXvfb ? 'xvfb-run' : command;
  const finalArgs = useXvfb ? ['-a', command, ...commandArgs] : commandArgs;
  const result = spawnSync(finalCommand, finalArgs, {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 180000
  });
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  if (result.error) throw new Error(`${label} could not start: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`${label} failed (exit ${result.status}):\n${output.slice(-2000)}`);
  }
  return output;
}

function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const summary = {
    ok: true,
    platform: process.platform,
    electron: (() => {
      const r = spawnSync(electronBinary, ['--version'], { encoding: 'utf8' });
      return (r.stdout || '').trim();
    })(),
    fixture: path.relative(root, fixture),
    screenshots: {},
    popout: null
  };

  for (const size of ['1100x680', '1920x1080']) {
    const dir = path.join(outDir, size);
    const log = run(
      process.execPath,
      [
        path.join(root, 'scripts', 'screenshots.js'),
        '--direct',
        '--pages',
        'economy,economy-detail,economy-replay,economy-capture,economy-foundation,economy-foundation-forecast,economy-foundation-smooth,economy-session-smooth,economy-adaptive',
        '--economy-fixture',
        fixture,
        '--out',
        dir,
        '--size',
        size,
        '--lang',
        'en'
      ],
      { label: `screenshots ${size}` }
    );
    fs.writeFileSync(path.join(dir, 'screenshots.log'), log);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    if (!manifest.pages || manifest.pages.length !== 9) throw new Error(`screenshots ${size} did not produce all pages`);
    for (const page of manifest.pages) {
      if (!page.bytes) throw new Error(`missing screenshot ${size} ${page.name}`);
    }
    summary.screenshots[size] = {
      dir: path.relative(root, dir),
      manifest: JSON.parse(JSON.stringify(manifest)),
      log: path.relative(root, path.join(dir, 'screenshots.log'))
    };
    console.log(`PASS ${size} Economy screenshots (${manifest.pages.map(p => p.name).join(', ')})`);
  }

  const huDir = path.join(outDir, '1100x680-hu');
  const huLog = run(
    process.execPath,
    [
      path.join(root, 'scripts', 'screenshots.js'),
      '--direct',
      '--pages',
      'economy-replay,economy-session-smooth',
      '--economy-fixture',
      fixture,
      '--out',
      huDir,
      '--size',
      '1100x680',
      '--lang',
      'hu'
    ],
    { label: 'screenshots 1100x680-hu' }
  );
  fs.writeFileSync(path.join(huDir, 'screenshots.log'), huLog);
  const huManifest = JSON.parse(fs.readFileSync(path.join(huDir, 'manifest.json'), 'utf8'));
  if (!huManifest.pages || huManifest.pages.length !== 2) throw new Error('screenshots 1100x680-hu did not produce Hungarian pages');
  summary.screenshots['1100x680-hu'] = {
    dir: path.relative(root, huDir),
    manifest: JSON.parse(JSON.stringify(huManifest)),
    log: path.relative(root, path.join(huDir, 'screenshots.log'))
  };
  console.log(`PASS 1100x680-hu Economy screenshots (${huManifest.pages.map(p => p.name).join(', ')})`);

  const popoutDir = path.join(outDir, 'popout');
  const popoutLog = run(
    electronBinary,
    [path.join(root, 'scripts', 'economy-popout-smoke.js'), '--no-sandbox', '--out', popoutDir],
    { label: 'popout smoke', env: { DEMOLAB_ECONOMY_FIXTURE: fixture } }
  );
  fs.writeFileSync(path.join(popoutDir, 'popout-smoke.log'), popoutLog);
  const popoutEvidence = JSON.parse(fs.readFileSync(path.join(popoutDir, 'popout-evidence.json'), 'utf8'));
  if (!popoutEvidence.ok) throw new Error(`popout smoke failed: ${popoutEvidence.error}`);
  if (!popoutEvidence.capture?.previewLoaded) throw new Error('popout smoke did not render the capture preview');
  summary.popout = {
    evidence: path.relative(root, path.join(popoutDir, 'popout-evidence.json')),
    log: path.relative(root, path.join(popoutDir, 'popout-smoke.log')),
    screenshot: path.relative(root, path.join(popoutDir, 'popout.png')),
    alwaysOnTop: popoutEvidence.pin.afterRepin.native,
    boundsPersisted: popoutEvidence.boundsPersistence.reopened,
    capture: popoutEvidence.capture
  };
  console.log('PASS real Electron pop-out smoke (always-on-top + pin toggle + bounds persistence)');

  fs.writeFileSync(path.join(outDir, 'evidence.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`Saved Electron/Linux Economy evidence in ${path.relative(root, outDir)}`);
}

try {
  main();
} catch (error) {
  console.error('FAIL economy Electron smoke:', error?.message || error);
  process.exit(1);
}
