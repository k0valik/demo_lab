// HLAE installation, version and pinned-release helpers. CS2 session launch/console control lives in
// src/lib/hlaeSession.js. HLAE has to match the installed CS2 build, so keep this pin explicit and
// update it deliberately when a newer release is needed; downloads are checked against the pinned
// size and SHA-256.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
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

// ffmpeg output options per encoder, for HLAE's "mirv_streams settings add ffmpeg".
const FFMPEG_OPTS = {
  h264_nvenc: '-c:v h264_nvenc -preset p5 -rc vbr -cq 23 -b:v 0 -pix_fmt yuv420p',
  h264_amf: '-c:v h264_amf -quality quality -rc cqp -qp_i 21 -qp_p 23 -pix_fmt yuv420p',
  h264_qsv: '-c:v h264_qsv -global_quality 23 -pix_fmt nv12',
  libx264: '-c:v libx264 -preset veryfast -crf 21 -pix_fmt yuv420p'
};

const PINNED_RELEASE = {
  version: '2.193.2',
  published: '2026-11-24T03:15:52Z',
  url: 'https://github.com/advancedfx/advancedfx/releases/download/v2.193.2/hlae_2_193_2.zip',
  size: 9137061,
  sha256: '44eec643c4abbe2965b17a0b5e0a9afce5cb77f437b1907a5dd359c021e0dd86'
};

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file)
      .on('error', reject)
      .on('data', chunk => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')));
  });
}
// GitHub's download servers sometimes answer 5xx (e.g. 504) for a moment: retry a few times.
async function downloadWithRetry(url, file, attempts = 3) {
  for (let i = 1; ; i++) {
    try {
      return await download(url, file);
    } catch (e) {
      const retryable = !/HTTP 4\d\d/.test(e.message);
      if (i >= attempts || !retryable) throw new Error(`${e.message}${i > 1 ? ` (after ${i} attempts)` : ''}`);
      await new Promise(r => setTimeout(r, i * 3000));
    }
  }
}

function download(url, file, redirects = 5) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { 'User-Agent': 'cs2-demolab' }, timeout: 30000 }, res => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
          res.resume();
          return resolve(download(new URL(res.headers.location, url).toString(), file, redirects - 1));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`Download failed (HTTP ${res.statusCode})`));
        }
        const out = fs.createWriteStream(file);
        res.pipe(out);
        out.on('finish', () => out.close(resolve));
        out.on('error', reject);
      })
      .on('error', reject);
  });
}

const cmpVersion = (a, b) => {
  const pa = String(a).split('.').map(Number),
    pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
};

async function latestRelease() {
  return { ...PINNED_RELEASE };
}

function archiveName(release = PINNED_RELEASE) {
  return path.basename(new URL(release.url).pathname);
}

// The Windows installer ships the verified HLAE archive as an extraResource; source runs can stage
// it under build/hlae. Runtime downloads remain only as a repair fallback when no bundled copy exists.
function bundledArchive(release = PINNED_RELEASE) {
  const name = archiveName(release);
  const candidates = [];
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'hlae', name));
  candidates.push(path.join(__dirname, '..', '..', 'build', 'hlae', name));
  return candidates.find(file => fs.existsSync(file)) || null;
}

async function verifiedArchive(file, release) {
  try {
    if (fs.statSync(file).size !== release.size) return false;
    return !!release.sha256 && (await sha256File(file)) === release.sha256;
  } catch {
    return false;
  }
}

// Extracts the pinned release zip (bundled if present, otherwise downloaded and verified), next to
// the current install, and swaps folders.
async function installRelease(release, dir, ffmpegPath) {
  if (process.platform !== 'win32') throw new Error('HLAE is only supported on Windows.');
  const parent = path.dirname(dir);
  const fresh = `${dir}.new`,
    old = `${dir}.old`;
  fs.rmSync(fresh, { recursive: true, force: true });
  fs.rmSync(old, { recursive: true, force: true });

  const bundled = bundledArchive(release);
  let zip = bundled && (await verifiedArchive(bundled, release)) ? bundled : null;
  let downloadedZip = null;
  if (!zip) {
    zip = path.join(parent, `hlae_${release.version}.zip`);
    downloadedZip = zip;
    await downloadWithRetry(release.url, zip);
    if (!(await verifiedArchive(zip, release))) {
      fs.rmSync(zip, { force: true });
      throw new Error('The HLAE download is damaged (checksum mismatch).');
    }
  }

  try {
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${fresh.replace(/'/g, "''")}' -Force`
      ],
      { windowsHide: true }
    );
  } finally {
    if (downloadedZip) fs.rmSync(downloadedZip, { force: true });
  }
  if (!isInstalled(fresh)) {
    fs.rmSync(fresh, { recursive: true, force: true });
    throw new Error('The HLAE archive does not contain HLAE.exe.');
  }
  const version = hlaeVersion(fresh);
  if (version !== release.version) {
    fs.rmSync(fresh, { recursive: true, force: true });
    throw new Error(`The HLAE archive contains version ${version || 'unknown'}, expected ${release.version}.`);
  }
  if (fs.existsSync(dir)) fs.renameSync(dir, old);
  fs.renameSync(fresh, dir);
  fs.rmSync(old, { recursive: true, force: true });
  fs.writeFileSync(hlaeFiles(dir).ini, `[Ffmpeg]\r\nPath=${ffmpegPath}\r\n`);
  return hlaeVersion(dir);
}

module.exports = {
  hlaeFiles,
  isInstalled,
  missingFiles,
  hlaeVersion,
  FFMPEG_OPTS,
  latestRelease,
  installRelease,
  bundledArchive,
  archiveName,
  verifiedArchive,
  cmpVersion,
  cs2Pids,
  PINNED_RELEASE
};
