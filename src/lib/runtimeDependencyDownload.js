// Generic verified download executor (`builtin-download`) for runtime dependencies.
//
// Security model (see fork_docs/runtime-dependencies.md §5.1/§8):
// - Only exact manifest-pinned URLs under the official origin's release prefix are accepted; redirects
//   are followed manually and limited to trusted hosts for that origin.
// - Bytes are streamed to a `.part` file inside the dependency store's temp staging folder while the
//   size and SHA-256 are enforced; nothing is extracted or installed unless both match exactly.
// - Archives are parsed by small built-in safe extractors (zip, tar.gz, plain file): path traversal,
//   absolute/drive paths, backslashes, symlinks/hardlinks/special entries, encrypted entries, zip
//   bombs and oversized layouts are rejected. `tar.xz` is explicitly unsupported (no bundled xz).
// - Extracted required files are validated, staged, and atomically swapped into the managed
//   `<userData>/<managedDir>` folder; the previous installation is restored on any failure.
// - The transport (`fetchImpl`) is injected; without one the executor reports
//   `DOWNLOAD_EXECUTOR_UNAVAILABLE` and never touches the network. Nothing in this module runs at
//   startup or on a timer: callers only invoke `downloadAndInstall` after explicit user consent.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { ORIGINS, safeRelative, safeFileName, isObject } = require('./runtimeDependencyManifest');

const INSTALL_MARKER = '.demolab-install.json';
const DEFAULT_LIMITS = Object.freeze({
  maxEntries: 10000,
  maxEntryBytes: 512 * 1024 * 1024,
  maxTotalBytes: 2 * 1024 * 1024 * 1024,
  maxCompressionRatio: 400,
  maxRedirects: 5,
  maxPathLength: 240
});
// GitHub release assets redirect to GitHub's CDN hosts; nodejs.org never redirects off-host.
const GITHUB_REDIRECT_HOSTS = Object.freeze([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com'
]);
const REDIRECT_HOSTS = Object.freeze({
  hlae: GITHUB_REDIRECT_HOSTS,
  ffmpeg: GITHUB_REDIRECT_HOSTS,
  fraglight: GITHUB_REDIRECT_HOSTS,
  gegenschlag: GITHUB_REDIRECT_HOSTS,
  obs: GITHUB_REDIRECT_HOSTS,
  'awpy-data': GITHUB_REDIRECT_HOSTS,
  'ocr-rs': GITHUB_REDIRECT_HOSTS,
  node: Object.freeze(['nodejs.org'])
});
const SHA256_RE = /^[0-9a-f]{64}$/;

function codedError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function headerValue(res, name) {
  try {
    if (res?.headers && typeof res.headers.get === 'function') return res.headers.get(name);
    if (res?.headers && typeof res.headers === 'object') {
      const lower = name.toLowerCase();
      if (res.headers[lower] !== undefined) return res.headers[lower];
      if (res.headers[name] !== undefined) return res.headers[name];
    }
  } catch {}
  return null;
}

function isAllowedInitialUrl(url, origin, tag) {
  const allowed = ORIGINS[origin];
  if (!allowed) return false;
  if (typeof tag !== 'string' || !tag || /[\\/]/.test(tag)) return false;
  if (typeof url !== 'string' || !url.startsWith('https://')) return false;
  if (/[\\]/.test(url) || /(?:%2e|%2f|%5c)/i.test(url) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(url)) return false;
  if (!url.startsWith(`${allowed.downloadPrefix}${tag}/`)) return false;
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password || parsed.protocol !== 'https:') return false;
    return parsed.pathname.startsWith(new URL(`${allowed.downloadPrefix}${tag}/`).pathname);
  } catch {
    return false;
  }
}

function isAllowedRedirectUrl(url, origin, tag) {
  if (typeof url !== 'string' || !url.startsWith('https://')) return false;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
  if (/[\\]/.test(url) || /(?:%2e|%2f|%5c)/i.test(url) || /\/\.\.(?:\/|$)/.test(url)) return false;
  const hosts = REDIRECT_HOSTS[origin];
  if (!hosts || !hosts.includes(parsed.hostname)) return false;
  if (url.includes('releases/latest')) return false;
  // GitHub release assets either stay on the exact pinned release URL or redirect to a CDN host.
  if (parsed.hostname === 'github.com') return isAllowedInitialUrl(url, origin, tag);
  if (origin === 'node') return isAllowedInitialUrl(url, origin, tag);
  return parsed.pathname.length > 1;
}

// Re-validates the manifest-resolved target right before any download: official origin allowlist,
// exact pinned tag URL prefix, exact size and SHA-256, archive kind and safe layout.
function validateDownloadTarget(effective) {
  if (!isObject(effective)) throw codedError('DOWNLOAD_TARGET_INVALID', 'Invalid download target.');
  if (effective.supported === false) throw codedError('DOWNLOAD_TARGET_INVALID', `${effective.title || effective.id} is not available on this OS.`);
  if (effective.delivery !== 'download' || effective.executor !== 'builtin-download') {
    throw codedError('DOWNLOAD_TARGET_INVALID', `${effective.title || effective.id} is not a built-in download dependency.`);
  }
  const download = effective.download;
  if (!isObject(download)) throw codedError('DOWNLOAD_TARGET_INVALID', 'Missing pinned download target.');
  const origin = effective.origin;
  const allowed = ORIGINS[origin];
  if (!allowed) throw codedError('DOWNLOAD_TARGET_INVALID', 'Unknown official origin allowlist key.');
  if (effective.repository !== allowed.repository) {
    throw codedError('DOWNLOAD_TARGET_INVALID', `Pinned repository does not match the official origin for ${effective.id}.`);
  }
  if (!isAllowedInitialUrl(download.url, origin, effective.tag)) {
    throw codedError('DOWNLOAD_TARGET_INVALID', `Download URL is not under the official pinned origin prefix for ${effective.id}.`);
  }
  if (!Number.isSafeInteger(download.size) || download.size <= 0) {
    throw codedError('DOWNLOAD_TARGET_INVALID', 'Download size must be a positive integer.');
  }
  if (typeof download.sha256 !== 'string' || !SHA256_RE.test(download.sha256) || /^0+$/.test(download.sha256)) {
    throw codedError('DOWNLOAD_TARGET_INVALID', 'Download SHA-256 must be an exact lowercase hex digest.');
  }
  if (!['zip', 'tar.gz', 'tar.xz', 'file'].includes(download.archive)) {
    throw codedError('DOWNLOAD_TARGET_INVALID', 'Unsupported archive type in download target.');
  }
  if (!safeRelative(effective.managedDir)) {
    throw codedError('DOWNLOAD_TARGET_INVALID', 'Downloaded dependencies require a safe managed directory.');
  }
  if (download.archive === 'file') {
    if (!safeFileName(download.fileName)) throw codedError('DOWNLOAD_TARGET_INVALID', 'File target requires a safe plain fileName.');
    if (download.root !== undefined || download.executable !== undefined) {
      throw codedError('DOWNLOAD_TARGET_INVALID', 'File target must not declare an archive root or executable.');
    }
  } else {
    if (!Array.isArray(download.files) || download.files.length === 0 || download.files.some(file => !safeRelative(file))) {
      throw codedError('DOWNLOAD_TARGET_INVALID', 'Archive target must list safe required files.');
    }
    if (download.root !== undefined && !safeRelative(download.root)) {
      throw codedError('DOWNLOAD_TARGET_INVALID', 'Archive root must be a safe relative path.');
    }
    if (download.executable !== undefined && (!safeRelative(download.executable) || !download.files.includes(download.executable))) {
      throw codedError('DOWNLOAD_TARGET_INVALID', 'Executable must be a safe relative path listed in files.');
    }
  }
  return effective;
}

// ---------- CRC-32 (zip entries) ----------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function safeEntryPath(raw, limits = DEFAULT_LIMITS) {
  if (typeof raw !== 'string' || !raw) return null;
  if (raw.length > (limits.maxPathLength || DEFAULT_LIMITS.maxPathLength)) return null;
  if (/[\0\r\n]/.test(raw) || raw.includes('\\')) return null;
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) return null;
  const trimmed = raw.endsWith('/') ? raw.slice(0, -1) : raw;
  if (!trimmed) return null;
  const parts = trimmed.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) return null;
  if (parts[parts.length - 1] === INSTALL_MARKER) return null;
  // Reject control characters and Windows-reserved device names in any segment.
  for (const part of parts) {
    if (/[\x00-\x1f<>:"|?*]/.test(part)) return null;
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)) return null;
    if (part.endsWith('.') || part.endsWith(' ')) return null;
  }
  return parts.join('/');
}

function safeDestination(destRoot, rel) {
  const resolvedRoot = path.resolve(destRoot);
  const target = path.resolve(resolvedRoot, ...rel.split('/'));
  if (target !== resolvedRoot && !target.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', 'Archive entry escapes the extraction directory.');
  }
  return target;
}

function writeExtractedFile(fsImpl, destRoot, rel, data, executable) {
  const target = safeDestination(destRoot, rel);
  const dir = path.dirname(target);
  fsImpl.mkdirSync(dir, { recursive: true });
  // Never follow a pre-existing symlink in the destination tree.
  try {
    if (fsImpl.lstatSync(target).isSymbolicLink()) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', 'Archive would overwrite a symlink.');
  } catch (error) {
    if (error?.code === 'DOWNLOAD_ARCHIVE_UNSAFE') throw error;
  }
  fsImpl.writeFileSync(target, data, { mode: executable ? 0o755 : 0o644 });
  try {
    fsImpl.chmodSync?.(target, executable ? 0o755 : 0o644);
  } catch {}
  return target;
}

function checkEntryBudget(limits, state, size) {
  if (state.entries + 1 > limits.maxEntries) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', 'Archive contains too many entries.');
  if (size > limits.maxEntryBytes) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', 'Archive entry exceeds the size limit.');
  if (state.total + size > limits.maxTotalBytes) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', 'Archive exceeds the total uncompressed size limit.');
  state.entries += 1;
  state.total += size;
}

// Parses a zip buffer and extracts every regular file into `destDir`. Returns relative file paths.
function extractZipArchive(bytes, destDir, { limits = DEFAULT_LIMITS, fsImpl = fs } = {}) {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  if (!Buffer.isBuffer(bytes) || bytes.length < 22) throw codedError('DOWNLOAD_ARCHIVE_INVALID', 'Not a zip file.');
  let eocd = -1;
  const minEocd = Math.max(0, bytes.length - 22 - 0xffff);
  for (let i = bytes.length - 22; i >= minEocd; i--) {
    if (bytes.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw codedError('DOWNLOAD_ARCHIVE_INVALID', 'Not a zip file.');
  const disk = bytes.readUInt16LE(eocd + 4);
  const cdDisk = bytes.readUInt16LE(eocd + 6);
  const onDisk = bytes.readUInt16LE(eocd + 8);
  const count = bytes.readUInt16LE(eocd + 10);
  const cdSize = bytes.readUInt32LE(eocd + 12);
  const cdOffset = bytes.readUInt32LE(eocd + 16);
  if (disk !== 0 || cdDisk !== 0 || onDisk !== count) throw codedError('DOWNLOAD_ARCHIVE_INVALID', 'Multi-disk zip archives are not supported.');
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw codedError('DOWNLOAD_ARCHIVE_INVALID', 'ZIP64 archives are not supported.');
  }
  if (cdOffset + cdSize > bytes.length) throw codedError('DOWNLOAD_ARCHIVE_INVALID', 'Corrupt zip directory.');
  fsImpl.mkdirSync(destDir, { recursive: true });
  const budget = { entries: 0, total: 0 };
  const seen = new Set();
  const files = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || bytes.readUInt32LE(p) !== 0x02014b50) throw codedError('DOWNLOAD_ARCHIVE_INVALID', 'Corrupt zip directory.');
    const flags = bytes.readUInt16LE(p + 8);
    const method = bytes.readUInt16LE(p + 10);
    const crc = bytes.readUInt32LE(p + 16);
    const csize = bytes.readUInt32LE(p + 20);
    const usize = bytes.readUInt32LE(p + 24);
    const nameLen = bytes.readUInt16LE(p + 28);
    const extraLen = bytes.readUInt16LE(p + 30);
    const commentLen = bytes.readUInt16LE(p + 32);
    const externalAttrs = bytes.readUInt32LE(p + 38);
    const localOffset = bytes.readUInt32LE(p + 42);
    if (p + 46 + nameLen + extraLen + commentLen > bytes.length) throw codedError('DOWNLOAD_ARCHIVE_INVALID', 'Corrupt zip entry.');
    const rawName = bytes.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (flags & 0x1) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', 'Encrypted zip entries are not supported.');
    if (method !== 0 && method !== 8) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', `Unsupported zip compression method ${method}.`);
    if (csize === 0xffffffff || usize === 0xffffffff || localOffset === 0xffffffff) {
      throw codedError('DOWNLOAD_ARCHIVE_INVALID', 'ZIP64 archives are not supported.');
    }
    const isDir = rawName.endsWith('/');
    const rel = safeEntryPath(rawName, lim);
    if (!rel) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', `Unsafe archive entry path: ${JSON.stringify(rawName)}`);
    if (seen.has(rel)) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', `Duplicate archive entry: ${rel}`);
    seen.add(rel);
    // Unix mode in the high 16 bits of external attributes; reject symlinks and special files.
    const unixMode = (externalAttrs >>> 16) & 0xffff;
    const fileType = unixMode & 0o170000;
    if (fileType === 0o120000) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', `Symlink entries are not allowed: ${rel}`);
    if (fileType && fileType !== 0o100000 && fileType !== 0o040000) {
      throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', `Special file entries are not allowed: ${rel}`);
    }
    const dosDir = (externalAttrs & 0x10) !== 0;
    if (isDir) {
      if (unixMode && fileType && fileType !== 0o040000) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', `Invalid directory entry: ${rel}`);
      continue;
    }
    if (dosDir && !isDir) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', `Invalid directory entry: ${rel}`);
    if (unixMode && fileType === 0o040000) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', `Directory marked as file: ${rel}`);
    checkEntryBudget(lim, budget, usize);
    if (usize > 0 && csize < usize && usize / Math.max(1, csize) > lim.maxCompressionRatio) {
      throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', `Archive entry compression ratio exceeds the limit: ${rel}`);
    }
    if (localOffset + 30 > bytes.length || bytes.readUInt32LE(localOffset) !== 0x04034b50) {
      throw codedError('DOWNLOAD_ARCHIVE_INVALID', `Corrupt local zip header: ${rel}`);
    }
    const localNameLen = bytes.readUInt16LE(localOffset + 26);
    const localExtraLen = bytes.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + csize > bytes.length) throw codedError('DOWNLOAD_ARCHIVE_INVALID', `Truncated zip entry: ${rel}`);
    const raw = bytes.subarray(dataStart, dataStart + csize);
    let data;
    if (method === 0) {
      if (csize !== usize) throw codedError('DOWNLOAD_ARCHIVE_INVALID', `Stored zip entry size mismatch: ${rel}`);
      data = Buffer.from(raw);
    } else {
      try {
        data = zlib.inflateRawSync(raw, { maxOutputLength: Math.min(lim.maxEntryBytes, usize) + 1 });
      } catch {
        throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', `Could not safely inflate zip entry: ${rel}`);
      }
    }
    if (data.length !== usize) throw codedError('DOWNLOAD_ARCHIVE_INVALID', `Zip entry size mismatch: ${rel}`);
    if (crc32(data) !== crc) throw codedError('DOWNLOAD_ARCHIVE_INVALID', `Zip entry checksum mismatch: ${rel}`);
    const executable = (unixMode & 0o111) !== 0;
    writeExtractedFile(fsImpl, destDir, rel, data, executable);
    files.push(rel);
  }
  return files;
}

function cstr(buf, start, length) {
  const slice = buf.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.toString('utf8', 0, end < 0 ? slice.length : end);
}

function parseOctal(buf, start, length) {
  const text = cstr(buf, start, length).trim();
  if (!text) return 0;
  if (!/^[0-7]+$/.test(text)) return NaN;
  return parseInt(text, 8);
}

// Parses an uncompressed tar buffer (ustar / GNU additional header 'x' skipped) safely.
function extractTarBuffer(tar, destDir, { limits = DEFAULT_LIMITS, fsImpl = fs } = {}) {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  fsImpl.mkdirSync(destDir, { recursive: true });
  const budget = { entries: 0, total: 0 };
  const seen = new Set();
  const files = [];
  let offset = 0;
  let zeroBlocks = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) {
      zeroBlocks += 1;
      offset += 512;
      if (zeroBlocks >= 2) break;
      continue;
    }
    zeroBlocks = 0;
    const storedChecksum = parseOctal(header, 148, 8);
    if (!Number.isFinite(storedChecksum)) throw codedError('DOWNLOAD_ARCHIVE_INVALID', 'Corrupt tar header checksum.');
    let checksum = 0;
    for (let i = 0; i < 512; i++) checksum += i >= 148 && i < 156 ? 0x20 : header[i];
    if (checksum !== storedChecksum) throw codedError('DOWNLOAD_ARCHIVE_INVALID', 'Tar header checksum mismatch.');
    const typeflag = String.fromCharCode(header[156] || 0x30);
    if (typeflag === 'x' || typeflag === 'g') {
      // PAX extended headers are rare for our pinned archives; reject rather than silently mis-parse.
      throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', 'PAX tar headers are not supported.');
    }
    if (typeflag === 'L' || typeflag === 'K') throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', 'GNU long-name tar entries are not supported.');
    if (!['0', '\0', '5'].includes(typeflag)) {
      throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', `Unsupported tar entry type ${JSON.stringify(typeflag)}.`);
    }
    const size = parseOctal(header, 124, 12);
    if (!Number.isFinite(size) || size < 0) throw codedError('DOWNLOAD_ARCHIVE_INVALID', 'Corrupt tar entry size.');
    const name = cstr(header, 0, 100);
    const magic = cstr(header, 257, 5);
    const prefix = magic.startsWith('ustar') ? cstr(header, 345, 155) : '';
    const rawName = prefix ? `${prefix}/${name}` : name;
    const isDir = typeflag === '5' || rawName.endsWith('/');
    const rel = safeEntryPath(rawName, lim);
    if (!rel) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', `Unsafe archive entry path: ${JSON.stringify(rawName)}`);
    if (seen.has(rel)) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', `Duplicate archive entry: ${rel}`);
    seen.add(rel);
    const dataStart = offset + 512;
    const padded = Math.ceil(size / 512) * 512;
    if (dataStart + padded > tar.length + 512 || dataStart + size > tar.length) {
      throw codedError('DOWNLOAD_ARCHIVE_INVALID', `Truncated tar entry: ${rel}`);
    }
    if (isDir) {
      if (size !== 0) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', `Directory tar entry has data: ${rel}`);
      offset = dataStart + padded;
      continue;
    }
    checkEntryBudget(lim, budget, size);
    const mode = parseOctal(header, 100, 8);
    const executable = Number.isFinite(mode) && (mode & 0o111) !== 0;
    const data = Buffer.from(tar.subarray(dataStart, dataStart + size));
    writeExtractedFile(fsImpl, destDir, rel, data, executable);
    files.push(rel);
    offset = dataStart + padded;
  }
  return files;
}

function extractTarGzArchive(bytes, destDir, { limits = DEFAULT_LIMITS, fsImpl = fs } = {}) {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  if (!Buffer.isBuffer(bytes) || bytes.length < 18) throw codedError('DOWNLOAD_ARCHIVE_INVALID', 'Not a gzip archive.');
  let tar;
  try {
    tar = zlib.gunzipSync(bytes, { maxOutputLength: lim.maxTotalBytes + 1024 * 1024 });
  } catch (error) {
    if (/Too large|ERR_BUFFER_TOO_LARGE|maxOutputLength/i.test(String(error?.code || error?.message || ''))) {
      throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', 'Compressed archive exceeds the decompressed size limit.');
    }
    throw codedError('DOWNLOAD_ARCHIVE_INVALID', 'Corrupt gzip archive.');
  }
  return extractTarBuffer(tar, destDir, { limits: lim, fsImpl });
}

// ---------- Verified download + atomic install ----------
async function readResponseBody(res, onChunk) {
  const body = res?.body;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) await onChunk(Buffer.from(value));
      }
    } finally {
      try {
        reader.releaseLock?.();
      } catch {}
    }
    return;
  }
  if (body && typeof body[Symbol.asyncIterator] === 'function') {
    for await (const chunk of body) {
      await onChunk(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return;
  }
  if (body && (Buffer.isBuffer(body) || body instanceof Uint8Array)) {
    await onChunk(Buffer.from(body));
    return;
  }
  if (typeof res?.arrayBuffer === 'function') {
    await onChunk(Buffer.from(await res.arrayBuffer()));
    return;
  }
  if (typeof body === 'string') {
    await onChunk(Buffer.from(body));
    return;
  }
  throw codedError('DOWNLOAD_HTTP_ERROR', 'Download response had no readable body.');
}

async function fetchVerifiedResponse(url, origin, tag, { fetchImpl, limits, userAgent, onLog }) {
  let current = url;
  let redirects = 0;
  while (true) {
    let res;
    try {
      res = await fetchImpl(current, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'User-Agent': userAgent }
      });
    } catch (error) {
      throw codedError('DOWNLOAD_HTTP_ERROR', `Network request failed: ${error?.message || error}`);
    }
    if (!res || typeof res !== 'object') throw codedError('DOWNLOAD_HTTP_ERROR', 'Download transport returned no response.');
    const status = Number(res.status);
    const location = headerValue(res, 'location');
    const isRedirect = [301, 302, 303, 307, 308].includes(status) || (status === 0 && !!location);
    if (isRedirect || (location && res.ok === false)) {
      if (!location) throw codedError('DOWNLOAD_REDIRECT_REJECTED', 'Redirect without a Location header was rejected.');
      redirects += 1;
      if (redirects > limits.maxRedirects) throw codedError('DOWNLOAD_REDIRECT_REJECTED', 'Too many redirects while downloading.');
      let next;
      try {
        next = new URL(location, current).toString();
      } catch {
        throw codedError('DOWNLOAD_REDIRECT_REJECTED', 'Redirect target is not a valid URL.');
      }
      if (!isAllowedRedirectUrl(next, origin, tag)) {
        throw codedError('DOWNLOAD_REDIRECT_REJECTED', `Redirect target is not an allowlisted host for ${origin}.`);
      }
      onLog?.(`redirect ${redirects}: ${new URL(next).hostname}`);
      current = next;
      continue;
    }
    if (!res.ok) throw codedError('DOWNLOAD_HTTP_ERROR', `Download failed (HTTP ${Number.isFinite(status) && status ? status : '?'}).`);
    if (typeof res.url === 'string' && res.url && res.url !== current) {
      if (!isAllowedRedirectUrl(res.url, origin, tag)) {
        throw codedError('DOWNLOAD_REDIRECT_REJECTED', 'Download was redirected to a non-allowlisted URL.');
      }
    }
    return res;
  }
}

function titleFor(effective) {
  return effective.title || effective.id || 'dependency';
}

// Creates the verified downloader. Injectable: store (tempDir/managedPath), fetchImpl, fs, clock, limits.
function createRuntimeDependencyDownloader({
  store,
  fetchImpl = null,
  fs: fsImpl = fs,
  clock = Date.now,
  limits = {},
  userAgent = 'cs2-demolab'
} = {}) {
  if (!store || typeof store.tempDir !== 'function' || typeof store.managedPath !== 'function') {
    throw new Error('RuntimeDependencyDownloader requires a dependency store.');
  }
  const lim = { ...DEFAULT_LIMITS, ...(isObject(limits) ? limits : {}) };

  async function downloadAndInstall(effective, { onProgress = () => {}, onLog = () => {}, manifestRelease = '' } = {}) {
    validateDownloadTarget(effective);
    const title = titleFor(effective);
    if (typeof fetchImpl !== 'function') {
      throw codedError(
        'DOWNLOAD_EXECUTOR_UNAVAILABLE',
        `No verified download transport is configured for ${title}; no network request was made.`
      );
    }
    const download = effective.download;
    if (download.archive === 'tar.xz') {
      throw codedError('DOWNLOAD_ARCHIVE_UNSUPPORTED', `tar.xz archives are not supported by the built-in downloader (${title}).`);
    }
    const report = (phase, progress, step) => {
      try {
        onProgress({ phase, progress: Math.max(0, Math.min(1, progress)), step });
      } catch {}
    };
    const log = message => {
      try {
        onLog(String(message));
      } catch {}
    };
    const temp = store.tempDir(effective.id);
    const partFile = path.join(temp, 'download.part');
    const extractedDir = path.join(temp, 'extracted');
    const stagedDir = path.join(temp, 'install');
    const backupDir = path.join(temp, 'previous');
    try {
      report('downloading', 0, 'download');
      log(`downloading ${title} from pinned release ${effective.tag || effective.version}`);
      const res = await fetchVerifiedResponse(download.url, effective.origin, effective.tag, {
        fetchImpl,
        limits: lim,
        userAgent,
        onLog: log
      });
      const announced = headerValue(res, 'content-length');
      if (announced !== null && announced !== undefined && String(announced).trim() !== '') {
        const length = Number(announced);
        if (Number.isFinite(length) && length !== download.size) {
          throw codedError('DOWNLOAD_SIZE_MISMATCH', `Download size mismatch for ${title}: expected ${download.size} bytes, server announced ${length}.`);
        }
      }
      const fd = fsImpl.openSync(partFile, 'w', 0o600);
      let written = 0;
      const hash = crypto.createHash('sha256');
      try {
        await readResponseBody(res, async chunk => {
          if (!chunk.length) return;
          written += chunk.length;
          if (written > download.size) {
            throw codedError('DOWNLOAD_SIZE_MISMATCH', `Download exceeded the pinned size (${download.size} bytes) for ${title}.`);
          }
          fsImpl.writeSync(fd, chunk);
          hash.update(chunk);
          report('downloading', 0.7 * (written / download.size), 'download');
        });
      } finally {
        try {
          fsImpl.closeSync(fd);
        } catch {}
      }
      if (written !== download.size) {
        throw codedError('DOWNLOAD_SIZE_MISMATCH', `Download size mismatch for ${title}: expected ${download.size} bytes, got ${written}.`);
      }
      const actualSha = hash.digest('hex');
      if (actualSha !== download.sha256.toLowerCase()) {
        throw codedError('DOWNLOAD_CHECKSUM_MISMATCH', `Downloaded ${title} failed SHA-256 verification (checksum mismatch).`);
      }
      log(`verified ${title} (${download.size} bytes, sha256 ${actualSha.slice(0, 12)}…)`);

      report('verifying', 0.78, 'verify');
      const bytes = fsImpl.readFileSync(partFile);
      report('extracting', 0.84, 'extract');
      let extractedFiles;
      if (download.archive === 'zip') {
        extractedFiles = extractZipArchive(bytes, extractedDir, { limits: lim, fsImpl });
      } else if (download.archive === 'tar.gz') {
        extractedFiles = extractTarGzArchive(bytes, extractedDir, { limits: lim, fsImpl });
      } else {
        fsImpl.mkdirSync(extractedDir, { recursive: true });
        const out = safeDestination(extractedDir, download.fileName);
        fsImpl.writeFileSync(out, bytes, { mode: 0o644 });
        extractedFiles = [download.fileName];
      }

      // Validate required layout inside the extracted tree (root-prefixed archives are stripped).
      const rootRel = download.root ? safeEntryPath(download.root, lim) : null;
      if (download.root && !rootRel) throw codedError('DOWNLOAD_TARGET_INVALID', 'Invalid archive root.');
      const baseDir = rootRel ? path.join(extractedDir, ...rootRel.split('/')) : extractedDir;
      let baseIsDir = false;
      try {
        const stat = fsImpl.lstatSync(baseDir);
        baseIsDir = stat.isDirectory() && !stat.isSymbolicLink();
      } catch {}
      if (!baseIsDir) throw codedError('DOWNLOAD_LAYOUT_INVALID', `The archive for ${title} does not contain the expected root folder.`);
      const required = download.archive === 'file' ? download.files || [download.fileName] : download.files;
      const installFiles = [];
      const prefix = rootRel ? `${rootRel}/` : '';
      for (const rel of extractedFiles) {
        if (prefix && !rel.startsWith(prefix)) continue;
        const stripped = prefix ? rel.slice(prefix.length) : rel;
        if (!safeRelative(stripped)) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', `Unsafe extracted path: ${rel}`);
        installFiles.push(stripped);
      }
      if (!installFiles.length) throw codedError('DOWNLOAD_LAYOUT_INVALID', `The archive for ${title} contained no installable files.`);
      fsImpl.mkdirSync(stagedDir, { recursive: true });
      for (const rel of installFiles) {
        const src = path.join(extractedDir, ...(prefix ? prefix.split('/') : []), ...rel.split('/'));
        let stat;
        try {
          stat = fsImpl.lstatSync(src);
        } catch {
          throw codedError('DOWNLOAD_LAYOUT_INVALID', `Extracted file is missing: ${rel}`);
        }
        if (stat.isSymbolicLink() || !stat.isFile()) throw codedError('DOWNLOAD_ARCHIVE_UNSAFE', `Extracted entry is not a regular file: ${rel}`);
        const dest = safeDestination(stagedDir, rel);
        fsImpl.mkdirSync(path.dirname(dest), { recursive: true });
        fsImpl.copyFileSync(src, dest);
        try {
          fsImpl.chmodSync?.(dest, stat.mode & 0o111 ? 0o755 : 0o644);
        } catch {}
      }
      for (const rel of required || []) {
        if (!safeRelative(rel)) throw codedError('DOWNLOAD_TARGET_INVALID', 'Unsafe required file path.');
        const file = path.join(stagedDir, ...rel.split('/'));
        let stat = null;
        try {
          stat = fsImpl.lstatSync(file);
        } catch {}
        if (!stat || stat.isSymbolicLink() || !stat.isFile()) {
          throw codedError('DOWNLOAD_LAYOUT_INVALID', `The archive for ${title} is missing a required file: ${rel}`);
        }
      }
      const marker = {
        schema: 1,
        id: effective.id,
        version: effective.version,
        tag: effective.tag || '',
        sha256: download.sha256,
        size: download.size,
        url: download.url,
        source: effective.source || '',
        license: effective.license || '',
        executor: 'builtin-download',
        manifestRelease: manifestRelease || '',
        installedAt: clock()
      };
      fsImpl.writeFileSync(path.join(stagedDir, INSTALL_MARKER), `${JSON.stringify(marker, null, 2)}\n`, { mode: 0o600 });

      report('installing', 0.95, 'install');
      const finalDir = store.managedPath(effective.managedDir);
      fsImpl.mkdirSync(path.dirname(finalDir), { recursive: true });
      let existing = false;
      try {
        const existingStat = fsImpl.lstatSync(finalDir);
        if (existingStat.isSymbolicLink()) throw codedError('DOWNLOAD_INSTALL_FAILED', `Managed folder for ${title} is a symlink.`);
        existing = true;
      } catch (error) {
        if (error?.code === 'DOWNLOAD_INSTALL_FAILED') throw error;
      }
      if (existing) {
        try {
          fsImpl.renameSync(finalDir, backupDir);
        } catch {
          throw codedError('DOWNLOAD_INSTALL_FAILED', `Could not move the existing ${title} installation aside.`);
        }
      }
      try {
        fsImpl.renameSync(stagedDir, finalDir);
      } catch (error) {
        if (existing) {
          try {
            fsImpl.renameSync(backupDir, finalDir);
          } catch {}
        }
        throw codedError('DOWNLOAD_INSTALL_FAILED', `Could not install ${title}: ${error?.message || error}`);
      }
      if (existing) {
        try {
          fsImpl.rmSync(backupDir, { recursive: true, force: true });
        } catch {}
      }
      log(`installed ${title} into ${finalDir}`);
      report('installing', 1, 'complete');
      return {
        ok: true,
        managed: { path: finalDir, files: installFiles, marker: INSTALL_MARKER },
        record: {
          version: effective.version,
          sha256: download.sha256,
          size: download.size,
          url: download.url,
          source: effective.source || '',
          license: effective.license || '',
          tag: effective.tag || '',
          commit: effective.commit || '',
          executor: 'builtin-download',
          managedDir: effective.managedDir,
          path: finalDir,
          manifestRelease: manifestRelease || '',
          installedAt: marker.installedAt
        }
      };
    } finally {
      try {
        fsImpl.rmSync(temp, { recursive: true, force: true });
      } catch {}
    }
  }

  return {
    hasTransport: typeof fetchImpl === 'function',
    limits: lim,
    downloadAndInstall
  };
}

module.exports = {
  DEFAULT_LIMITS,
  INSTALL_MARKER,
  REDIRECT_HOSTS,
  codedError,
  isAllowedInitialUrl,
  isAllowedRedirectUrl,
  validateDownloadTarget,
  crc32,
  safeEntryPath,
  extractZipArchive,
  extractTarGzArchive,
  createRuntimeDependencyDownloader
};
