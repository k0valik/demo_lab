// Ensures the pinned FFmpeg archive is cached locally, verifies its exact size and SHA-256, and
// extracts the files needed by the app. Archives are not committed: CI and local builds download the
// exact FFmpeg-Builds release recorded in vendor/ffmpeg/PIN.json.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { verifyFile, downloadFile } = require('./pinned-download');

const PIN = require('../vendor/ffmpeg/PIN.json');
const VERSION_FILE = 'clipforge_version.txt';
const cacheDir = process.env.DEMOLAB_FFMPEG_CACHE || path.join(__dirname, '..', 'build', 'ffmpeg-cache');

const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// FragLight's sidecar reads this metadata file next to the bundled FFmpeg binary to report its
// version/source and compare against the pinned manifest instead of treating the bundled build as
// an unversioned custom override. Keep the exact pinned manifest version.
function writeVersionMetadata(dest, pin = PIN) {
  const file = path.join(dest, VERSION_FILE);
  fs.writeFileSync(file, pin.commit);
  return file;
}

function archivePath(platform) {
  const asset = PIN.assets[platform];
  if (!asset) throw new Error(`No pinned FFmpeg build for ${platform}.`);
  return path.join(cacheDir, asset.archive);
}

function verifyAsset(platform, file = archivePath(platform)) {
  const asset = PIN.assets[platform];
  if (!asset) throw new Error(`No pinned FFmpeg build for ${platform}.`);
  if (!fs.existsSync(file)) throw new Error(`Pinned FFmpeg archive is missing: ${path.relative(process.cwd(), file)}`);
  const size = fs.statSync(file).size;
  if (size !== asset.size) throw new Error(`FFmpeg archive size mismatch for ${asset.archive}: got ${size}, expected ${asset.size}`);
  const digest = sha256(file);
  if (digest !== asset.sha256)
    throw new Error(`FFmpeg archive checksum mismatch for ${asset.archive}: got ${digest}, expected ${asset.sha256}`);
  return { ...asset, file };
}

async function ensureAsset(platform, { log = () => {} } = {}) {
  const asset = PIN.assets[platform];
  if (!asset) throw new Error(`No pinned FFmpeg build for ${platform}.`);
  const file = archivePath(platform);
  if (!verifyFile(file, asset)) {
    await downloadFile(asset.url, file, { log, label: asset.archive });
    if (!verifyFile(file, asset)) {
      fs.rmSync(file, { force: true });
      throw new Error(`FFmpeg archive checksum mismatch for ${asset.archive} (expected ${asset.sha256}).`);
    }
  }
  return { ...asset, file };
}

// Copies the pinned platform files into dest (flat: ffmpeg(.exe), DLLs on Windows, LICENSE.txt).
async function extractAsset(platform, dest, { log = () => {} } = {}) {
  const asset = await ensureAsset(platform, { log });
  fs.mkdirSync(dest, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-ffmpeg-'));
  try {
    if (platform === 'win32') {
      // Windows' bundled bsdtar handles zip files and reports errors with a non-zero exit code
      // (unlike Windows PowerShell 5.1's Expand-Archive, which can leave a partial extraction).
      try {
        execFileSync('tar', ['-xf', asset.archive, '-C', tmp], {
          cwd: path.dirname(asset.file),
          windowsHide: true,
          stdio: 'pipe'
        });
      } catch (e) {
        const detail = e.stderr?.toString().trim();
        throw new Error(`Could not extract ${asset.archive}${detail ? `: ${detail}` : ''}`);
      }
      for (const rel of asset.files) {
        const src = path.join(tmp, asset.root, rel);
        if (!fs.existsSync(src)) throw new Error(`FFmpeg archive is missing ${rel}.`);
        fs.copyFileSync(src, path.join(dest, path.basename(rel)));
      }
    } else if (platform === 'linux') {
      const wanted = asset.files.map(rel => `${asset.root}/${rel}`);
      try {
        execFileSync('tar', ['-xf', asset.file, '-C', tmp, '--strip-components=1', ...wanted], { stdio: 'pipe' });
      } catch (e) {
        const detail = e.stderr?.toString().trim();
        throw new Error(`Could not extract ${asset.archive}${detail ? `: ${detail}` : ''}`);
      }
      for (const rel of asset.files) {
        const src = path.join(tmp, rel);
        if (!fs.existsSync(src)) throw new Error(`FFmpeg archive is missing ${rel}.`);
        const out = path.join(dest, path.basename(rel));
        fs.copyFileSync(src, out);
        if (path.basename(rel) === 'ffmpeg') fs.chmodSync(out, 0o755);
      }
    } else {
      throw new Error(`No FFmpeg extraction support for ${platform}.`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const versionFile = writeVersionMetadata(dest, PIN);
  return {
    ...asset,
    commit: PIN.commit,
    binary: path.join(dest, platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'),
    license: path.join(dest, 'LICENSE.txt'),
    versionFile
  };
}

module.exports = {
  PIN,
  VERSION_FILE,
  cacheDir,
  archivePath,
  verifyAsset,
  ensureAsset,
  writeVersionMetadata,
  extractAsset
};
