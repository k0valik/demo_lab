// Shared helpers for build-time downloads of pinned third-party archives: download to a cache,
// verify the exact size and SHA-256 recorded in the pin metadata, and never trust a partial file.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function verifyFile(file, { size, sha256: expected }) {
  try {
    if (fs.statSync(file).size !== size) return false;
    return sha256(file) === expected;
  } catch {
    return false;
  }
}

async function downloadFile(url, dest, { log = () => {}, label = path.basename(dest) } = {}) {
  const part = dest + '.part';
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.rmSync(part, { force: true });
  log(`downloading ${label} from ${url}`);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': 'cs2-demolab' }
    });
    if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status}): ${url}`);
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(part));
    fs.renameSync(part, dest);
  } catch (e) {
    fs.rmSync(part, { force: true });
    throw e;
  }
}

module.exports = { sha256, verifyFile, downloadFile };
