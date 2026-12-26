// Local HLAE helpers: file layout, installed version and missing-file checks, plus CS2 process
// discovery. CS2 session launch/console control lives in src/lib/hlaeSession.js. HLAE/FFmpeg
// downloads and updates are owned by the FragLight sidecar using the vetted targets from
// vendor/recording-assets/PIN.json (driven from Settings → Dependencies / recording preflight).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function hlaeFiles(dir) {
  return {
    exe: path.join(dir, 'HLAE.exe'),
    hook: path.join(dir, 'x64', 'AfxHookSource2.dll'),
    ini: path.join(dir, 'ffmpeg', 'ffmpeg.ini')
  };
}

function hlaeVersion(dir) {
  try {
    const xml = fs.readFileSync(path.join(dir, 'changelog.xml'), 'utf8');
    return /<version>([\d.]+)<\/version>/.exec(xml)?.[1] || 'unknown';
  } catch {
    return null;
  }
}

// Lists what is missing or unreadable (e.g. removed or locked by an antivirus) — empty when HLAE is usable.
function missingFiles(dir, platform = process.platform) {
  if (platform !== 'win32') return ['HLAE is only supported on Windows'];
  if (!dir) return ['HLAE folder'];
  const f = hlaeFiles(dir);
  return [f.exe, f.hook]
    .filter(p => {
      try {
        fs.accessSync(p, fs.constants.R_OK);
        return false;
      } catch (e) {
        return true;
      }
    })
    .map(p => `${path.relative(dir, p)}`);
}

function isInstalled(dir, platform = process.platform) {
  return missingFiles(dir, platform).length === 0;
}

function cs2Pids() {
  if (process.platform !== 'win32') return [];
  try {
    const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq cs2.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true });
    return [...out.matchAll(/"cs2\.exe","(\d+)"/gi)].map(m => Number(m[1]));
  } catch {
    return [];
  }
}

module.exports = {
  hlaeFiles,
  hlaeVersion,
  missingFiles,
  isInstalled,
  cs2Pids
};
