const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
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
  parseCli
} = require('../scripts/check-recording-assets');
const { loadManifest } = require('../src/lib/recordingAssetPins');

const root = path.join(__dirname, '..');
const script = path.join(root, 'scripts', 'check-recording-assets.js');

function hlaeRelease(tag = 'v2.194.0', { digest = true, wrongRepo = false } = {}) {
  const archive = `hlae_${tag.replace(/^v/, '').replace(/\./g, '_')}.zip`;
  return {
    tag_name: tag,
    assets: [
      {
        name: archive,
        browser_download_url: `https://github.com/${wrongRepo ? 'evil/advancedfx' : 'advancedfx/advancedfx'}/releases/download/${tag}/${archive}`,
        size: 12345678,
        ...(digest ? { digest: `sha256:${'b'.repeat(64)}` } : {})
      }
    ]
  };
}

function ffmpegRelease(tag = 'autobuild-2026-12-28-12-44', version = 'N-130600-gabcdef1234', { digest = false } = {}) {
  const make = (platform, suffix) => ({
    name: `ffmpeg-${version}-${suffix}`,
    browser_download_url: `https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/${tag}/ffmpeg-${version}-${suffix}`,
    size: platform === 'win32' ? 111 : 222,
    ...(digest ? { digest: `sha256:${'c'.repeat(64)}` } : {})
  });
  return {
    tag_name: tag,
    assets: [make('win32', 'win64-gpl-shared.zip'), make('linux', 'linux64-gpl.tar.xz')]
  };
}

test('pure version/digest/error helpers parse and report unusual upstream values', () => {
  assert.deepEqual(parseHlaeVersion('v2.193.2'), [2, 193, 2]);
  assert.deepEqual(parseHlaeVersion('2.193.2'), [2, 193, 2]);
  assert.equal(parseHlaeVersion('nightly'), null);
  assert.deepEqual(parseFfmpegVersion('N-130505-g065ec55e1d'), { build: 130505, hash: '065ec55e1d' });
  assert.equal(parseFfmpegVersion('not-a-version'), null);
  assert.equal(parseGithubDigest(`sha256:${'a'.repeat(64)}`), 'a'.repeat(64));
  assert.equal(parseGithubDigest('md5:abc'), null);

  const rate = normalizeGithubError({ message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1767225600' }, 'https://api.github.com/x');
  assert.match(rate, /rate limit exceeded/);
  assert.match(rate, /resets/);
  assert.match(rate, /fixtures|retry/);
  const retryAfter = normalizeGithubError({ message: 'secondary rate limit' }, 429, { 'retry-after': '60' }, 'https://api.github.com/x');
  assert.match(retryAfter, /retry after 60s/);
  assert.match(normalizeGithubError({ message: 'not found' }, 404, {}, 'https://api.github.com/x'), /HTTP 404/);
});

test('HLAE comparison reports newer candidates, up-to-date state and rejects invalid upstream data', () => {
  const pin = loadManifest();
  const newer = compareHlae(pin, hlaeRelease('v2.194.0'));
  assert.equal(newer.asset, 'hlae');
  assert.equal(newer.current, 'v2.193.2');
  assert.equal(newer.latest, 'v2.194.0');
  assert.equal(newer.newer, true);
  assert.equal(newer.upToDate, false);
  assert.equal(newer.sha256, 'b'.repeat(64));
  assert.equal(newer.verifiedBy, 'github_digest');
  assert.match(newer.url, /advancedfx\/advancedfx\/releases\/download\/v2\.194\.0\/hlae_2_194_0\.zip$/);

  const current = compareHlae(pin, hlaeRelease('v2.193.2'));
  assert.equal(current.newer, false);
  assert.equal(current.upToDate, true);

  const older = compareHlae(pin, hlaeRelease('v2.190.0'));
  assert.equal(older.newer, false);
  assert.equal(older.upToDate, true);

  const noDigest = compareHlae(pin, hlaeRelease('v2.194.0', { digest: false }));
  assert.equal(noDigest.newer, true);
  assert.equal(noDigest.sha256, null);
  assert.equal(noDigest.verifiedBy, 'requires_vetting');

  const wrongRepo = compareHlae(pin, hlaeRelease('v2.194.0', { wrongRepo: true }));
  assert.match(wrongRepo.error, /no official HLAE \.zip asset/);
  assert.equal(wrongRepo.newer, undefined);

  assert.match(compareHlae(pin, { error: 'GitHub API rate limit exceeded' }).error, /rate limit/);
  assert.match(compareHlae(pin, { tag_name: 'nightly', assets: [] }).error, /unrecognized/);
  assert.equal(findHlaeAsset({ assets: [{ name: 'other.zip', browser_download_url: 'https://github.com/advancedfx/advancedfx/releases/download/v1/other.zip' }] }), null);
});

test('FFmpeg comparison reports newer release/assets and handles missing or unverifiable assets', () => {
  const pin = loadManifest();
  const newer = compareFfmpeg(pin, ffmpegRelease());
  assert.equal(newer.current, 'N-130505-g065ec55e1d');
  assert.equal(newer.latest, 'N-130600-gabcdef1234');
  assert.equal(newer.newer, true);
  assert.equal(newer.upToDate, false);
  assert.equal(newer.releaseTag, 'autobuild-2026-12-28-12-44');
  assert.equal(newer.assets.win32.archive, 'ffmpeg-N-130600-gabcdef1234-win64-gpl-shared.zip');
  assert.equal(newer.assets.win32.url, 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-28-12-44/ffmpeg-N-130600-gabcdef1234-win64-gpl-shared.zip');
  assert.equal(newer.assets.win32.size, 111);
  assert.equal(newer.assets.win32.sha256, null);
  assert.equal(newer.assets.linux.archive, 'ffmpeg-N-130600-gabcdef1234-linux64-gpl.tar.xz');
  assert(newer.notes.some(note => /no GitHub digest/.test(note)));

  const digest = compareFfmpeg(pin, ffmpegRelease(undefined, undefined, { digest: true }));
  assert.equal(digest.assets.win32.sha256, 'c'.repeat(64));
  assert.equal(digest.notes.length, 0);

  const same = compareFfmpeg(
    pin,
    ffmpegRelease('autobuild-2026-12-21-12-44', 'N-130505-g065ec55e1d')
  );
  assert.equal(same.newer, false);
  assert.equal(same.upToDate, true);

  // replace pinned source tag mismatch while same build -> newer candidate
  const sameBuildDifferentTag = compareFfmpeg(
    pin,
    ffmpegRelease('autobuild-2026-12-28-12-44', 'N-130505-g065ec55e1d')
  );
  assert.equal(sameBuildDifferentTag.newer, true);

  const arrayRelease = compareFfmpeg(pin, [ffmpegRelease('autobuild-2026-12-28-12-44', 'N-130600-gabcdef1234')]);
  assert.equal(arrayRelease.newer, true);

  const missingPlatform = ffmpegRelease();
  missingPlatform.assets = missingPlatform.assets.filter(a => !/win64/.test(a.name));
  const partial = compareFfmpeg(pin, missingPlatform);
  assert.equal(partial.assets.win32, null);
  assert.ok(partial.assets.linux);
  assert.equal(partial.newer, true);

  assert.match(compareFfmpeg(pin, { error: 'GitHub request failed (HTTP 500)' }).error, /HTTP 500/);
  assert.match(compareFfmpeg(pin, { tag_name: 'other', assets: [] }).error, /no upstream FFmpeg-Builds release/);
  assert.equal(normalizeFfmpegRelease(null).error, 'no upstream release data');
});

test('comparePins builds read-only report with recommendations and local pin info', () => {
  const manifest = loadManifest();
  const report = comparePins({
    manifest,
    hlaeRelease: hlaeRelease('v2.194.0'),
    ffmpegRelease: ffmpegRelease(),
    pins: collectPinnedInfo()
  });
  assert.equal(report.schema, 1);
  assert.equal(report.hadError, false);
  assert.equal(report.hlae.newer, true);
  assert.equal(report.ffmpeg.newer, true);
  assert.equal(report.pins.fraglight.commit, '376b16c476c010e2a1f5ff265f19bcb16c54da0a');
  assert(report.recommendations.some(line => /vendor\/recording-assets\/PIN\.json/.test(line)));
  assert(report.recommendations.some(line => /node scripts\/test\.js/.test(line)));
  assert(report.recommendations.some(line => /Pinned local inputs: FragLight/.test(line)));
  const formatted = formatReport(report);
  assert.match(formatted, /HLAE: pinned v2\.193\.2, upstream latest v2\.194\.0 -> NEWER CANDIDATE/);
  assert.match(formatted, /FFmpeg: pinned N-130505-g065ec55e1d/);
  assert.match(formatted, /win32: ffmpeg-N-130600-gabcdef1234-win64-gpl-shared\.zip/);
  assert.match(formatted, /Suggestions \/ commands:/);
  assert.equal(buildRecommendations(manifest, { hlae: { upToDate: true, current: 'v2.193.2', latest: 'v2.193.2' }, ffmpeg: { upToDate: true, current: 'N-130505-g065ec55e1d', latest: 'N-130505-g065ec55e1d', releaseTag: 'tag' } }).some(line => /is current/.test(line)), true);

  const withError = comparePins({ manifest, hlaeRelease: { error: 'rate limit' }, ffmpegRelease: { error: 'HTTP 503' }, pins: {} });
  assert.equal(withError.hadError, true);
  assert.match(withError.hlae.error, /rate limit/);
  assert.match(withError.ffmpeg.error, /HTTP 503/);
});

test('maintainer CLI uses fixtures without network and never writes pins', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-check-assets-'));
  try {
    const manifestPath = path.join(root, 'vendor', 'recording-assets', 'PIN.json');
    const beforeHash = crypto.createHash('sha256').update(fs.readFileSync(manifestPath)).digest('hex');
    const beforeMtime = fs.statSync(manifestPath).mtimeMs;
    const hlaeFixture = path.join(temp, 'hlae.json');
    const ffmpegFixture = path.join(temp, 'ffmpeg.json');
    fs.writeFileSync(hlaeFixture, JSON.stringify(hlaeRelease('v2.194.0')));
    fs.writeFileSync(ffmpegFixture, JSON.stringify([ffmpegRelease()]));

    const run = spawnSync(process.execPath, [script, '--hlae-json', hlaeFixture, '--ffmpeg-json', ffmpegFixture], {
      cwd: root,
      encoding: 'utf8',
      timeout: 15000
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    assert.match(run.stdout, /NEWER CANDIDATE/);
    assert.match(run.stdout, /vendor\/recording-assets\/PIN\.json/);
    assert.match(run.stdout, /node scripts\/test\.js/);
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(manifestPath)).digest('hex'), beforeHash, 'manifest unchanged');
    assert.equal(fs.statSync(manifestPath).mtimeMs, beforeMtime, 'manifest not rewritten');

    const jsonRun = spawnSync(process.execPath, [script, '--json', '--hlae-json', hlaeFixture, '--ffmpeg-json', ffmpegFixture], {
      cwd: root,
      encoding: 'utf8',
      timeout: 15000
    });
    assert.equal(jsonRun.status, 0, jsonRun.stderr);
    const report = JSON.parse(jsonRun.stdout);
    assert.equal(report.hlae.newer, true);
    assert.equal(report.ffmpeg.newer, true);
    assert.equal(report.recommendations.length >= 2, true);

    const errorFixture = path.join(temp, 'error.json');
    fs.writeFileSync(errorFixture, JSON.stringify({ error: 'GitHub API rate limit exceeded (resets later); retry later' }));
    const errRun = spawnSync(process.execPath, [script, '--hlae-json', errorFixture, '--ffmpeg-json', ffmpegFixture], {
      cwd: root,
      encoding: 'utf8',
      timeout: 15000
    });
    assert.equal(errRun.status, 1);
    assert.match(errRun.stdout, /HLAE: ERROR: GitHub API rate limit exceeded/);
    assert.match(errRun.stdout, /FFmpeg: pinned N-130505-g065ec55e1d/);
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(manifestPath)).digest('hex'), beforeHash);

    const help = spawnSync(process.execPath, [script, '--help'], { cwd: root, encoding: 'utf8', timeout: 15000 });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /read-only/i);
    assert.match(help.stdout, /never edits pins/i);

    const badArg = spawnSync(process.execPath, [script, '--unknown'], { cwd: root, encoding: 'utf8', timeout: 15000 });
    assert.equal(badArg.status, 2);
    assert.match(badArg.stderr, /unknown argument/);
    assert.equal(fs.readFileSync(manifestPath, 'utf8').length > 0, true);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('CLI argument parsing accepts fixtures and rejects missing values', () => {
  assert.deepEqual(parseCli(['--json', '--hlae-json', 'a.json', '--ffmpeg-json', 'b.json']), {
    json: true,
    help: false,
    hlaeFixture: 'a.json',
    ffmpegFixture: 'b.json'
  });
  assert.throws(() => parseCli(['--hlae-json']), /requires a fixture file path/);
  assert.throws(() => parseCli(['--ffmpeg-json', '--json']), /requires a fixture file path/);
  assert.throws(() => parseCli(['--bogus']), /unknown argument/);
  assert.equal(parseCli(['--help']).help, true);
});
