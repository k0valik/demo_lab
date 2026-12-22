// Stages the pinned HLAE portable archive for the Windows installer. The archive is downloaded once
// into a local cache, verified against the exact size and SHA-256 in src/lib/hlae.js, then shipped as
// an extraResource so the app can install it from its bundle instead of downloading at runtime.
const fs = require('fs');
const path = require('path');
const { verifyFile, downloadFile } = require('./pinned-download');
const { PINNED_RELEASE } = require('../src/lib/hlae');

const cacheDir = process.env.DEMOLAB_HLAE_CACHE || path.join(__dirname, '..', 'build', 'hlae-cache');

function archiveName(release = PINNED_RELEASE) {
  return path.basename(new URL(release.url).pathname);
}

function verifyArchive(release, file) {
  if (!release?.sha256 || !release.size) return false;
  return verifyFile(file, release);
}

async function ensureHlaeArchive({ log = () => {} } = {}) {
  const release = PINNED_RELEASE;
  const file = path.join(cacheDir, archiveName(release));
  if (!verifyArchive(release, file)) {
    await downloadFile(release.url, file, { log, label: archiveName(release) });
    if (!verifyArchive(release, file)) {
      fs.rmSync(file, { force: true });
      throw new Error(`HLAE archive checksum mismatch (expected ${release.sha256}).`);
    }
  }
  return { release, file };
}

// Copies the verified archive and its license into dest for electron-builder's extraResources.
async function stageHlae(dest, { log = () => {} } = {}) {
  const { release, file } = await ensureHlaeArchive({ log });
  fs.mkdirSync(dest, { recursive: true });
  const out = path.join(dest, archiveName(release));
  fs.copyFileSync(file, out);
  fs.copyFileSync(path.join(__dirname, '..', 'vendor', 'hlae', 'LICENSE'), path.join(dest, 'LICENSE'));
  return { release, archive: out, license: path.join(dest, 'LICENSE') };
}

module.exports = { PINNED_RELEASE, cacheDir, archiveName, verifyArchive, ensureHlaeArchive, stageHlae };
