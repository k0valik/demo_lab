#!/usr/bin/env node
// Maintainer helper: compare the vetted DemoLab recording-asset manifest against official upstream
// releases and print candidate updates/commands. It never writes pins, downloads archives or
// installs anything. Network access happens only on an explicit CLI run without local fixtures;
// pure comparison helpers are exported for fixture-based tests.
const fs = require('fs');
const path = require('path');
const https = require('https');
const { loadManifest, HLAE_DOWNLOAD_PREFIX, FFMPEG_DOWNLOAD_PREFIX } = require('../src/lib/recordingAssetPins');

const ROOT = path.resolve(__dirname, '..');
const HLAE_RELEASE_API = 'https://api.github.com/repos/advancedfx/advancedfx/releases/latest';
const FFMPEG_RELEASES_API = 'https://api.github.com/repos/FFmpeg-Builds/FFmpeg-Builds/releases?per_page=10';
const FFMPEG_ASSET_PATTERNS = {
  win32: /^ffmpeg-(N-\d+-g[0-9a-f]+)-(win64-gpl-shared\.zip)$/i,
  linux: /^ffmpeg-(N-\d+-g[0-9a-f]+)-(linux64-gpl\.tar\.xz)$/i
};

function parseHlaeVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(value || '').trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function parseFfmpegVersion(value) {
  const match = /^N-(\d+)-g([0-9a-f]+)$/i.exec(String(value || '').trim());
  return match ? { build: Number(match[1]), hash: match[2].toLowerCase() } : null;
}

function compareNumberArrays(a, b) {
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

function normalizeGithubError(body, status, headers = {}, url = '') {
  const message =
    body && typeof body === 'object' && typeof body.message === 'string'
      ? body.message
      : typeof body === 'string'
        ? body
        : '';
  const rateLimited =
    status === 429 ||
    (status === 403 && (/rate limit/i.test(message) || String(headers['x-ratelimit-remaining'] || '') === '0'));
  if (rateLimited) {
    const reset = headers['x-ratelimit-reset'] ? new Date(Number(headers['x-ratelimit-reset']) * 1000).toISOString() : null;
    const retryAfter = headers['retry-after'] || null;
    return `GitHub API rate limit exceeded${url ? ` for ${url}` : ''}${reset ? ` (resets ${reset})` : ''}${
      retryAfter ? `, retry after ${retryAfter}s` : ''
    }; retry later or run with local fixtures`;
  }
  return `GitHub request failed (HTTP ${status})${url ? ` for ${url}` : ''}${message ? `: ${message}` : ''}`;
}

function findHlaeAsset(release) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  for (const asset of assets) {
    const name = String(asset?.name || '');
    const url = String(asset?.browser_download_url || '');
    if (!/^hlae_.*\.zip$/i.test(name)) continue;
    if (!url.startsWith(HLAE_DOWNLOAD_PREFIX)) continue;
    return {
      name,
      url,
      size: Number.isSafeInteger(asset.size) && asset.size > 0 ? asset.size : null,
      sha256: parseGithubDigest(asset.digest)
    };
  }
  return null;
}

function parseGithubDigest(value) {
  if (typeof value !== 'string') return null;
  const hex = value.trim().replace(/^sha256:/i, '').toLowerCase();
  return /^[0-9a-f]{64}$/.test(hex) ? hex : null;
}

// Pure HLAE comparison: pin section vs upstream release payload (or `{ error }`).
function compareHlae(pin, release) {
  const current = pin?.hlae?.version || null;
  if (!current) return { asset: 'hlae', error: 'manifest is missing hlae.version' };
  if (!release || release.error) {
    return { asset: 'hlae', current, error: String(release?.error || 'no upstream release data') };
  }
  const tag = String(release.tag_name || release.tag || '').trim();
  if (!parseHlaeVersion(tag)) {
    return { asset: 'hlae', current, error: `unrecognized upstream HLAE release tag: ${tag || '(missing)'}` };
  }
  const asset = findHlaeAsset(release);
  if (!asset) {
    return {
      asset: 'hlae',
      current,
      latest: tag,
      updateKnown: true,
      error: `no official HLAE .zip asset with an advancedfx/advancedfx download URL in release ${tag}`
    };
  }
  const newer = compareNumberArrays(parseHlaeVersion(tag), parseHlaeVersion(current)) > 0;
  return {
    asset: 'hlae',
    current,
    latest: tag,
    newer,
    upToDate: !newer,
    releaseUrl: `https://github.com/advancedfx/advancedfx/releases/tag/${tag}`,
    url: asset.url,
    archive: asset.name,
    size: asset.size,
    sha256: asset.sha256,
    verifiedBy: asset.sha256 ? 'github_digest' : 'requires_vetting'
  };
}

function normalizeFfmpegRelease(release) {
  if (!release || release.error) return { error: String(release?.error || 'no upstream release data') };
  const candidates = Array.isArray(release) ? release : [release];
  for (const candidate of candidates) {
    const assets = Array.isArray(candidate?.assets) ? candidate.assets : [];
    const found = {};
    for (const platform of Object.keys(FFMPEG_ASSET_PATTERNS)) {
      for (const asset of assets) {
        const name = String(asset?.name || '');
        const match = FFMPEG_ASSET_PATTERNS[platform].exec(name);
        if (!match) continue;
        const url = String(asset?.browser_download_url || '');
        if (!url.startsWith(FFMPEG_DOWNLOAD_PREFIX)) continue;
        found[platform] = {
          version: match[1],
          archive: name,
          url,
          size: Number.isSafeInteger(asset.size) && asset.size > 0 ? asset.size : null,
          sha256: parseGithubDigest(asset.digest)
        };
        break;
      }
    }
    if (found.win32 || found.linux) {
      return { release: candidate, found };
    }
  }
  return { error: 'no upstream FFmpeg-Builds release with official win64-gpl-shared/linux64-gpl assets found' };
}

// Pure FFmpeg comparison: pin section vs upstream release payload (single object or array).
function compareFfmpeg(pin, release) {
  const current = pin?.ffmpeg?.version || pin?.ffmpeg?.commit || null;
  if (!current || !parseFfmpegVersion(current)) {
    return { asset: 'ffmpeg', error: 'manifest is missing a recognizable ffmpeg.version' };
  }
  const normalized = normalizeFfmpegRelease(release);
  if (normalized.error) return { asset: 'ffmpeg', current, error: normalized.error };
  const { release: candidate, found } = normalized;
  const tag = String(candidate.tag_name || candidate.tag || '').trim();
  const latestEntry = found.win32 || found.linux;
  const latestVersion = latestEntry.version;
  const newer =
    parseFfmpegVersion(latestVersion).build > parseFfmpegVersion(current).build ||
    (parseFfmpegVersion(latestVersion).build === parseFfmpegVersion(current).build && tag !== (pin.ffmpeg.source || '').split('/').pop());
  const assets = {};
  for (const platform of Object.keys(FFMPEG_ASSET_PATTERNS)) {
    const entry = found[platform];
    assets[platform] = entry
      ? {
          archive: entry.archive,
          url: entry.url,
          size: entry.size,
          sha256: entry.sha256
        }
      : null;
  }
  return {
    asset: 'ffmpeg',
    current,
    latest: latestVersion,
    newer,
    upToDate: !newer,
    releaseTag: tag,
    releaseUrl: tag ? `https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/${tag}` : null,
    assets,
    notes: [
      found.win32 && !found.win32.sha256 ? 'win32 asset has no GitHub digest: vet/download and compute SHA-256 manually' : null,
      found.linux && !found.linux.sha256 ? 'linux asset has no GitHub digest: vet/download and compute SHA-256 manually' : null
    ].filter(Boolean)
  };
}

function readPinInfo(pinPath, key) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(ROOT, pinPath), 'utf8'));
    return key ? data[key] : data;
  } catch {
    return null;
  }
}

function collectPinnedInfo() {
  const fraglight = readPinInfo(path.join('vendor', 'fraglight', 'PIN.json'));
  const helper = readPinInfo(path.join('vendor', 'recording-helper', 'PIN.json'));
  const node = readPinInfo(path.join('vendor', 'node', 'PIN.json'));
  let demoparserCommit = null;
  try {
    demoparserCommit = fs.readFileSync(path.join(ROOT, 'vendor', 'demoparser2', 'BASE_COMMIT'), 'utf8').trim() || null;
  } catch {}
  return {
    fraglight: fraglight ? { commit: fraglight.commit, version: fraglight.version } : null,
    recordingHelper: helper
      ? { fraglightCommit: helper.fraglightCommit, hudSha256: helper.hudSha256 }
      : null,
    demoparser: { baseCommit: demoparserCommit },
    node: node ? { version: node.version } : null
  };
}

function buildRecommendations(manifest, report) {
  const commands = [];
  const hlae = report.hlae || {};
  if (hlae.error) {
    commands.push(`HLAE check failed: ${hlae.error}`);
  } else if (hlae.newer) {
    commands.push(
      `Vet HLAE ${hlae.latest} (${hlae.url}) and update vendor/recording-assets/PIN.json: hlae.version="${hlae.latest}", ` +
        `hlae.source="https://github.com/advancedfx/advancedfx/releases/tag/${hlae.latest}", hlae.url="${hlae.url}", ` +
        `hlae.size=${hlae.size ?? '<size>'}, hlae.sha256="${hlae.sha256 || '<sha256>'}"` +
        (hlae.sha256 ? '' : ' (no GitHub digest: download/verify SHA-256 manually)')
    );
  } else if (hlae.upToDate) {
    commands.push(`HLAE ${hlae.current} is current (upstream latest ${hlae.latest}).`);
  }
  const ffmpeg = report.ffmpeg || {};
  if (ffmpeg.error) {
    commands.push(`FFmpeg check failed: ${ffmpeg.error}`);
  } else if (ffmpeg.newer) {
    commands.push(
      `Vet FFmpeg ${ffmpeg.latest} from ${ffmpeg.releaseUrl || '<release>'} and update vendor/recording-assets/PIN.json ` +
        'ffmpeg.version/commit, ffmpeg.source, and both assets (archive/url/size/sha256/root/executable/files).'
    );
    for (const [platform, asset] of Object.entries(ffmpeg.assets || {})) {
      if (!asset) {
        commands.push(`  ${platform}: no matching upstream asset found in the candidate release`);
        continue;
      }
      commands.push(
        `  ${platform}: archive="${asset.archive}" url="${asset.url}" size=${asset.size ?? '<size>'} sha256="${asset.sha256 || '<sha256>'}"` +
          (asset.sha256 ? '' : ' (compute SHA-256 manually)')
      );
    }
  } else if (ffmpeg.upToDate) {
    commands.push(`FFmpeg ${ffmpeg.current} is current (upstream latest ${ffmpeg.latest} in ${ffmpeg.releaseTag}).`);
  }
  commands.push('After editing PIN.json deliberately: run `node scripts/test.js`, `node scripts/check-fraglight-contract.js`, then release DemoLab.');
  if (report.pins) {
    const { fraglight, recordingHelper, demoparser, node } = report.pins;
    commands.push(
      `Pinned local inputs: FragLight ${fraglight?.commit?.slice(0, 12) || '?'} (${fraglight?.version || '?'}), ` +
        `helper hud ${recordingHelper?.hudSha256?.slice(0, 12) || '?'}, ` +
        `demoparser ${demoparser?.baseCommit?.slice(0, 12) || '?'}, Node ${node?.version || '?'}. ` +
        'FragLight/POV/helper/demoparser changes ship via a new DemoLab release (no runtime self-update).'
    );
  }
  return commands;
}

function formatReport(report) {
  const lines = [];
  lines.push('Recording asset pin check (read-only; nothing is written or downloaded by this script).');
  const hlae = report.hlae || {};
  if (hlae.error) lines.push(`HLAE: ERROR: ${hlae.error}`);
  else
    lines.push(
      `HLAE: pinned ${hlae.current}, upstream latest ${hlae.latest} -> ${hlae.newer ? 'NEWER CANDIDATE' : 'up to date'}` +
        (hlae.url ? ` (${hlae.url}, size ${hlae.size ?? '?'}, sha256 ${hlae.sha256 || '<missing>'})` : '')
    );
  const ffmpeg = report.ffmpeg || {};
  if (ffmpeg.error) lines.push(`FFmpeg: ERROR: ${ffmpeg.error}`);
  else {
    lines.push(
      `FFmpeg: pinned ${ffmpeg.current}, upstream ${ffmpeg.releaseTag || '?'} -> ${ffmpeg.latest} ${ffmpeg.newer ? '(NEWER CANDIDATE)' : '(up to date)'}`
    );
    for (const [platform, asset] of Object.entries(ffmpeg.assets || {})) {
      if (asset) lines.push(`  ${platform}: ${asset.archive} (${asset.size ?? '?'} bytes, sha256 ${asset.sha256 || '<missing>'})`);
    }
    for (const note of ffmpeg.notes || []) lines.push(`  note: ${note}`);
  }
  if (report.pins) {
    lines.push(
      `Pins: FragLight ${report.pins.fraglight?.commit || '?'}, helper hud ${report.pins.recordingHelper?.hudSha256 || '?'}, ` +
        `demoparser ${report.pins.demoparser?.baseCommit || '?'}, Node ${report.pins.node?.version || '?'}`
    );
  }
  lines.push('Suggestions / commands:');
  for (const line of report.recommendations || []) lines.push(`- ${line}`);
  return lines.join('\n');
}

function comparePins({ manifest = loadManifest(), hlaeRelease, ffmpegRelease, pins = collectPinnedInfo() } = {}) {
  const hlae = compareHlae(manifest, hlaeRelease);
  const ffmpeg = compareFfmpeg(manifest, ffmpegRelease);
  const report = { schema: manifest.schema, hlae, ffmpeg, pins };
  report.recommendations = buildRecommendations(manifest, report);
  report.hadError = !!(hlae.error || ffmpeg.error);
  return report;
}

function httpsGetText(url, { headers = {}, timeoutMs = 20000, redirects = 5 } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'demolab-check-recording-assets', ...headers } }, res => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && redirects > 0) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        httpsGetText(next, { headers, timeoutMs, redirects: redirects - 1 }).then(resolve, reject);
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        body += chunk;
        if (body.length > 4 * 1024 * 1024) req.destroy(new Error('response too large'));
      });
      res.on('end', () => resolve({ status, headers: res.headers, body }));
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`request timed out after ${timeoutMs} ms: ${url}`)));
    req.on('error', reject);
  });
}

async function fetchGithubJson(url) {
  try {
    const res = await httpsGetText(url, { headers: { Accept: 'application/vnd.github+json' } });
    let parsed = null;
    try {
      parsed = res.body ? JSON.parse(res.body) : null;
    } catch {}
    if (res.status !== 200) {
      return { error: normalizeGithubError(parsed, res.status, res.headers, url) };
    }
    return parsed;
  } catch (error) {
    return { error: `request failed for ${url}: ${error.message}` };
  }
}

function readFixture(file) {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  return parsed;
}

function parseCli(argv = process.argv.slice(2)) {
  const opts = { json: false, help: false, hlaeFixture: null, ffmpegFixture: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--hlae-json' || arg === '--ffmpeg-json') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a fixture file path`);
      if (arg === '--hlae-json') opts.hlaeFixture = value;
      else opts.ffmpegFixture = value;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return opts;
}

const HELP = `Usage: node scripts/check-recording-assets.js [options]
Read-only maintainer helper: compares vendor/recording-assets/PIN.json with official upstream
HLAE (advancedfx/advancedfx) and FFmpeg-Builds releases and prints candidate updates/commands.
It never edits pins, downloads archives or installs assets. Network is used only on an explicit
CLI run unless local fixture files are supplied.

Options:
  --json                 Print machine-readable JSON report
  --hlae-json <file>     Use a saved GitHub release JSON fixture instead of querying (no network)
  --ffmpeg-json <file>   Use saved GitHub releases JSON fixture (single release or array)
  --help                 Show this help

Pins update workflow remains manual: vet upstream, edit vendor/recording-assets/PIN.json, run
node scripts/test.js, then ship a DemoLab release.`;

async function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseCli(argv);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (opts.help) {
    console.log(HELP);
    return 0;
  }
  const manifest = loadManifest();
  const hlaeRelease = opts.hlaeFixture ? readFixture(opts.hlaeFixture) : await fetchGithubJson(HLAE_RELEASE_API);
  const ffmpegRelease = opts.ffmpegFixture ? readFixture(opts.ffmpegFixture) : await fetchGithubJson(FFMPEG_RELEASES_API);
  const report = comparePins({ manifest, hlaeRelease, ffmpegRelease });
  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else console.log(formatReport(report));
  return report.hadError ? 1 : 0;
}

if (require.main === module) {
  main().then(
    code => process.exit(code),
    error => {
      console.error(error.stack || error.message);
      process.exit(2);
    }
  );
}

module.exports = {
  parseHlaeVersion,
  parseFfmpegVersion,
  parseGithubDigest,
  normalizeGithubError,
  findHlaeAsset,
  compareHlae,
  normalizeFfmpegRelease,
  compareFfmpeg,
  collectPinnedInfo,
  buildRecommendations,
  comparePins,
  formatReport,
  parseCli,
  fetchGithubJson,
  main
};
