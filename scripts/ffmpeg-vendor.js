// Verifies the pinned FFmpeg archives in vendor/ffmpeg and extracts the files needed by the app.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const PIN = require('../vendor/ffmpeg/PIN.json');
const vendorDir = path.join(__dirname, '..', 'vendor', 'ffmpeg');

const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function verifyAsset(platform) {
  const asset = PIN.assets[platform];
  if (!asset) throw new Error(`No pinned FFmpeg build for ${platform}.`);
  const file = path.join(vendorDir, asset.archive);
  if (!fs.existsSync(file)) throw new Error(`Pinned FFmpeg archive is missing: ${path.relative(process.cwd(), file)}`);
  const size = fs.statSync(file).size;
  if (size !== asset.size) throw new Error(`FFmpeg archive size mismatch for ${asset.archive}: got ${size}, expected ${asset.size}`);
  const digest = sha256(file);
  if (digest !== asset.sha256)
    throw new Error(`FFmpeg archive checksum mismatch for ${asset.archive}: got ${digest}, expected ${asset.sha256}`);
  return { ...asset, file };
}

// Copies the pinned platform files into dest (flat: ffmpeg(.exe), DLLs on Windows, LICENSE.txt).
function extractAsset(platform, dest) {
  const asset = verifyAsset(platform);
  fs.mkdirSync(dest, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-ffmpeg-'));
  try {
    if (platform === 'win32') {
      const quote = s => `'${s.replace(/'/g, "''")}'`;
      execFileSync(
        'powershell',
        ['-NoProfile', '-Command', `Expand-Archive -LiteralPath ${quote(asset.file)} -DestinationPath ${quote(tmp)} -Force`],
        { windowsHide: true, stdio: 'pipe' }
      );
      for (const rel of asset.files) {
        const src = path.join(tmp, asset.root, rel);
        if (!fs.existsSync(src)) throw new Error(`FFmpeg archive is missing ${rel}.`);
        fs.copyFileSync(src, path.join(dest, path.basename(rel)));
      }
    } else if (platform === 'linux') {
      const wanted = asset.files.map(rel => `${asset.root}/${rel}`);
      execFileSync('tar', ['-xf', asset.file, '-C', tmp, '--strip-components=1', ...wanted], { stdio: 'pipe' });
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
  return {
    ...asset,
    commit: PIN.commit,
    binary: path.join(dest, platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'),
    license: path.join(dest, 'LICENSE.txt')
  };
}

module.exports = { PIN, verifyAsset, extractAsset };
