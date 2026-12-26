#!/usr/bin/env node
// Read-only upstream release tracking for our component repositories and selected upstreams
// (FragLight, Gegenschlag, OBS Studio, awpy-data, Node.js). Companion to
// scripts/check-recording-assets.js (HLAE/FFmpeg). Never edits pins/downloads/installs anything.
// Network access happens only on an explicit CLI run without fixtures; CI runs it in the scheduled
// upstream-watch workflow, never in normal app/PR/test execution. Deterministic fixture mode:
//   --fraglight-json <file> --gegenschlag-json <file> --obs-json <file> --awpy-json <file>
//   --node-index-json <file>
const fs = require('fs');
const https = require('https');
const { normalizeGithubError } = require('./check-recording-assets');
const ROOT = require('path').resolve(__dirname, '..');

const FRAGLIGHT_PIN = require('../vendor/fraglight/PIN.json');
const GEGENSCHLAG_PIN = require('../vendor/gegenschlag/PIN.json');
const NODE_PIN = require('../vendor/node/PIN.json');
const RUNTIME_PIN = require('../vendor/runtime-dependencies/PIN.json');

const ENDPOINTS = {
  fraglight: `https://api.github.com/repos/${FRAGLIGHT_PIN.repository}/releases/latest`,
  gegenschlag: `https://api.github.com/repos/${GEGENSCHLAG_PIN.repository}/releases/latest`,
  obs: 'https://api.github.com/repos/obsproject/obs-studio/releases/latest',
  awpy: 'https://api.github.com/repos/pnxenopoulos/awpy-data/releases/latest',
  node: 'https://nodejs.org/dist/index.json'
};

function parseSemver(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(value || '').trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function compareParts(a, b) {
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff) return diff < 0 ? -1 : 1;
  }
  return 0;
}

function compareVersionStrings(current, latest) {
  const a = parseSemver(current);
  const b = parseSemver(latest);
  if (a && b) return compareParts(b, a);
  const na = Number(current);
  const nb = Number(latest);
  if (Number.isFinite(na) && Number.isFinite(nb) && String(current).trim() !== '' && String(latest).trim() !== '') return nb - na;
  return current === latest ? 0 : null;
}

function releaseSummary(release) {
  if (!release) return { error: 'no release data' };
  if (release.error) return { error: String(release.error) };
  if (release.status === 404 || release.notFound) {
    return { latest: null, noReleasePublished: true, newer: false, upToDate: false };
  }
  const tag = String(release.tag_name || release.tag || '').trim();
  if (!tag) return { error: 'release payload has no tag_name/tag' };
  return {
    latest: tag,
    name: release.name ? String(release.name) : null,
    htmlUrl: release.html_url ? String(release.html_url) : null,
    publishedAt: release.published_at ? String(release.published_at) : null,
    assets: Array.isArray(release.assets)
      ? release.assets.map(asset => ({ name: String(asset?.name || ''), size: asset?.size ?? null, sha256: parseDigest(asset?.digest) }))
      : []
  };
}

function parseDigest(value) {
  if (typeof value !== 'string') return null;
  const hex = value.trim().replace(/^sha256:/i, '').toLowerCase();
  return /^[0-9a-f]{64}$/.test(hex) ? hex : null;
}

function compareRelease({ name, current, repository, release, compare = compareVersionStrings }) {
  const summary = releaseSummary(release);
  if (summary.error) return { name, repository, current, error: summary.error };
  if (summary.noReleasePublished) {
    return { name, repository, current, latest: null, newer: false, upToDate: false, noReleasePublished: true };
  }
  const delta = compare(current, summary.latest);
  const newer = delta !== null ? delta > 0 : false;
  return {
    name,
    repository,
    current,
    latest: summary.latest,
    newer,
    upToDate: delta !== null ? delta <= 0 : false,
    comparable: delta !== null,
    htmlUrl: summary.htmlUrl,
    publishedAt: summary.publishedAt,
    assets: summary.assets
  };
}

function compareFragLightRelease(release, pin = FRAGLIGHT_PIN) {
  return compareRelease({ name: 'fraglight-engine', current: pin.version, repository: pin.repository, release });
}

function compareGegenschlagRelease(release, pin = GEGENSCHLAG_PIN) {
  return compareRelease({ name: 'gegenschlag-engine', current: pin.version, repository: pin.repository, release });
}

function compareObsRelease(release, pin = GEGENSCHLAG_PIN) {
  const current = pin.obs?.expectedVersion || '';
  const result = compareRelease({ name: 'obs-studio', current, repository: 'obsproject/obs-studio', release });
  if (!result.error) result.expectedWebSocketVersion = pin.obs?.expectedWebSocketVersion || '';
  return result;
}

function compareAwpyDataRelease(release, pin = RUNTIME_PIN) {
  const dep = (pin.dependencies || []).find(item => item.id === 'geometry');
  const current = dep?.pin?.version || '';
  return compareRelease({
    name: 'awpy-data',
    current,
    repository: dep?.pin?.repository || 'pnxenopoulos/awpy-data',
    release,
    compare: (a, b) => {
      const na = Number(a);
      const nb = Number(b);
      return Number.isFinite(na) && Number.isFinite(nb) ? (nb > na ? 1 : nb < na ? -1 : 0) : null;
    }
  });
}

function compareNodeIndex(index, pin = NODE_PIN) {
  const current = pin.version || '';
  if (!Array.isArray(index)) return { name: 'node', repository: 'nodejs/node', current, error: 'node index payload is not an array' };
  const entries = index
    .map(entry => ({ version: String(entry?.version || entry || '').replace(/^v/i, ''), lts: entry?.lts ?? false, files: entry?.files || [] }))
    .filter(entry => parseSemver(entry.version));
  if (!entries.length) return { name: 'node', repository: 'nodejs/node', current, error: 'node index has no parseable versions' };
  const currentParts = parseSemver(current);
  const sameMajor = entries
    .filter(entry => parseSemver(entry.version)[0] === currentParts?.[0])
    .sort((a, b) => compareParts(parseSemver(b.version), parseSemver(a.version)));
  const latestAll = entries.slice().sort((a, b) => compareParts(parseSemver(b.version), parseSemver(a.version)))[0];
  const latestLts = entries
    .filter(entry => entry.lts)
    .sort((a, b) => compareParts(parseSemver(b.version), parseSemver(a.version)))[0];
  const latestSameMajor = sameMajor[0] || null;
  return {
    name: 'node',
    repository: 'nodejs/node',
    current,
    latest: latestSameMajor?.version || null,
    latestSameMajor: latestSameMajor?.version || null,
    latestLts: latestLts?.version || null,
    latestOverall: latestAll?.version || null,
    newer: latestSameMajor ? compareParts(parseSemver(latestSameMajor.version), currentParts) > 0 : false,
    sameMajorNewer: latestSameMajor ? compareParts(parseSemver(latestSameMajor.version), currentParts) > 0 : false
  };
}

function buildRecommendations(report) {
  const recs = [];
  for (const [name, item] of Object.entries(report.sources || {})) {
    if (!item || item.error) continue;
    if (item.newer) {
      recs.push(`${name}: pinned ${item.current} < upstream ${item.latest}; vet release notes/sha and bump the unified manifest + component pin.`);
    }
  }
  return recs;
}

function httpsGetText(url, { headers = {}, timeoutMs = 20000, redirects = 5 } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'demolab-check-upstream-dependencies', ...headers } }, res => {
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

async function fetchJson(url, { allow404 = false } = {}) {
  try {
    const res = await httpsGetText(url, { headers: { Accept: 'application/vnd.github+json' } });
    let parsed = null;
    try {
      parsed = res.body ? JSON.parse(res.body) : null;
    } catch {}
    if (allow404 && res.status === 404) return { status: 404, notFound: true };
    if (res.status !== 200) return { error: normalizeGithubError(parsed, res.status, res.headers, url) };
    return parsed;
  } catch (error) {
    return { error: `request failed for ${url}: ${error.message}` };
  }
}

function readFixture(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function parseCli(argv = process.argv.slice(2)) {
  const opts = {
    json: false,
    help: false,
    fixtures: { fraglight: null, gegenschlag: null, obs: null, awpy: null, node: null }
  };
  const map = {
    '--fraglight-json': 'fraglight',
    '--gegenschlag-json': 'gegenschlag',
    '--obs-json': 'obs',
    '--awpy-json': 'awpy',
    '--node-index-json': 'node'
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (map[arg]) {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a fixture file path`);
      opts.fixtures[map[arg]] = value;
    } else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

const HELP = `Usage: node scripts/check-upstream-dependencies.js [options]
Read-only maintainer/CI helper: compares pinned FragLight, Gegenschlag, OBS Studio, awpy-data and
Node.js pins with upstream GitHub/nodejs.org release data. Never edits pins/downloads/installs.
Network is used only on explicit CLI runs; fixture files make it deterministic/offline.

Options:
  --json                     Print machine-readable JSON report
  --fraglight-json <file>    Saved GitHub release JSON fixture (FragLight)
  --gegenschlag-json <file>  Saved GitHub release JSON fixture (Gegenschlag)
  --obs-json <file>          Saved GitHub release JSON fixture (OBS Studio)
  --awpy-json <file>         Saved GitHub release JSON fixture (awpy-data)
  --node-index-json <file>   Saved nodejs.org/dist/index.json fixture
  --help                     Show this help
HLAE/FFmpeg remain covered by scripts/check-recording-assets.js.`;

async function main(argv = process.argv.slice(2), { fetchImpl = fetchJson } = {}) {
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
  const load = async (key, endpoint, allow404 = true) =>
    opts.fixtures[key] ? readFixture(opts.fixtures[key]) : fetchImpl(endpoint, { allow404 });
  const [fraglight, gegenschlag, obs, awpy, node] = await Promise.all([
    load('fraglight', ENDPOINTS.fraglight),
    load('gegenschlag', ENDPOINTS.gegenschlag),
    load('obs', ENDPOINTS.obs),
    load('awpy', ENDPOINTS.awpy),
    load('node', ENDPOINTS.node, false)
  ]);
  const report = {
    schema: 1,
    sources: {
      fraglight: compareFragLightRelease(fraglight),
      gegenschlag: compareGegenschlagRelease(gegenschlag),
      obs: compareObsRelease(obs),
      awpy: compareAwpyDataRelease(awpy),
      node: compareNodeIndex(node)
    },
    note: 'HLAE/FFmpeg upstream checks are in scripts/check-recording-assets.js. Newer candidates are report-only; pins bump only via maintainer release work.'
  };
  report.recommendations = buildRecommendations(report);
  report.hadError = Object.values(report.sources).some(item => item?.error);
  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log('Upstream dependency check (read-only):');
    for (const [name, item] of Object.entries(report.sources)) {
      if (item.error) console.log(`  ${name}: ERROR ${item.error}`);
      else if (item.noReleasePublished) console.log(`  ${name}: current ${item.current} (no release published yet)`);
      else console.log(`  ${name}: current ${item.current} -> upstream ${item.latest}${item.newer ? ' (newer candidate)' : ''}`);
    }
    for (const rec of report.recommendations) console.log(`  recommendation: ${rec}`);
  }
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
  ENDPOINTS,
  parseSemver,
  compareVersionStrings,
  releaseSummary,
  parseDigest,
  compareFragLightRelease,
  compareGegenschlagRelease,
  compareObsRelease,
  compareAwpyDataRelease,
  compareNodeIndex,
  buildRecommendations,
  parseCli,
  main
};
