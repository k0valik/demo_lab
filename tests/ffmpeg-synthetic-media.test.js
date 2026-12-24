// Synthetic-media execution tests for src/lib/ffmpeg.js wrappers. Uses the system ffmpeg (not the
// repo's extracted build) and tiny lavfi-generated clips in temp directories; skips cleanly when the
// test environment has no usable system ffmpeg. No fixtures/binaries are committed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const ffmpeg = require('../src/lib/ffmpeg');

function systemFfmpeg(tmp) {
  const bin = ffmpeg.resolve(null, {
    resourcesPath: '',
    repoRoot: path.join(tmp, 'no-repo-build'),
    userData: ''
  });
  if (!bin) return { bin: null, reason: 'no system ffmpeg in PATH' };
  const version = spawnSync(bin, ['-version'], { encoding: 'utf8', windowsHide: true });
  if (version.error || version.status !== 0) {
    return { bin: null, reason: `system ffmpeg could not execute: ${version.error?.message || `exit ${version.status}`}` };
  }
  const encoders = spawnSync(bin, ['-hide_banner', '-encoders'], { encoding: 'utf8', windowsHide: true });
  const text = String(encoders.stdout || '') + String(encoders.stderr || '');
  if (!/\blibx264\b/.test(text) || !/\baac\b/.test(text)) {
    return { bin: null, reason: 'system ffmpeg lacks libx264/aac encoders' };
  }
  return { bin, version: String(version.stdout || '').split('\n')[0].trim() };
}

async function makeClip(bin, file, { freq = 440, seconds = 0.6, audio = true } = {}) {
  const args = ['-y', '-hide_banner', '-f', 'lavfi', '-i', `testsrc2=size=160x90:rate=25:duration=${seconds}`];
  if (audio) args.push('-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${seconds}`);
  args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p');
  if (audio) args.push('-c:a', 'aac', '-ar', '48000', '-ac', '2', '-shortest');
  else args.push('-an');
  args.push('-movflags', '+faststart', file);
  await ffmpeg.run(bin, args);
}

test('ffmpeg wrappers execute against synthetic lavfi media', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-ffmpeg-synth-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const found = systemFfmpeg(dir);
  if (!found.bin) {
    t.skip(found.reason);
    return;
  }
  t.diagnostic(`system ffmpeg: ${found.bin} (${found.version})`);

  const a = path.join(dir, 'a.mp4');
  const b = path.join(dir, 'b.mp4');
  const muted = path.join(dir, 'muted.mp4');
  const tone = path.join(dir, 'tone.wav');
  await makeClip(found.bin, a, { freq: 440 });
  await makeClip(found.bin, b, { freq: 660 });
  await makeClip(found.bin, muted, { audio: false });
  await ffmpeg.run(found.bin, [
    '-y',
    '-hide_banner',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=220:duration=0.6',
    '-c:a',
    'pcm_s16le',
    tone
  ]);

  assert.equal(ffmpeg.path, found.bin, 'resolve records the active binary path');
  assert.equal(
    ffmpeg.resolve(null, { resourcesPath: '', repoRoot: path.join(dir, 'no-repo-build'), userData: '' }),
    found.bin
  );
  assert.equal(await ffmpeg.pickEncoder('libx264'), 'libx264');
  assert.equal(ffmpeg.encoder, 'libx264');

  const info = await ffmpeg.probe(a);
  assert.equal(info.width, 160);
  assert.equal(info.height, 90);
  assert.equal(info.fps, 25);
  assert.equal(info.hasAudio, true);
  assert(info.duration > 0.4 && info.duration < 0.9, `unexpected duration ${info.duration}`);
  const mutedInfo = await ffmpeg.probe(muted);
  assert.equal(mutedInfo.hasAudio, false);

  const joined = path.join(dir, 'joined.mp4');
  await ffmpeg.concat([a, b], joined);
  const joinedInfo = await ffmpeg.probe(joined);
  assert.equal(joinedInfo.width, 160);
  assert.equal(joinedInfo.height, 90);
  assert(joinedInfo.duration > 0.9 && joinedInfo.duration < 1.8, `unexpected joined duration ${joinedInfo.duration}`);
  const single = path.join(dir, 'single.mp4');
  await ffmpeg.concat([a], single);
  assert.deepEqual(fs.readFileSync(single), fs.readFileSync(a));

  const thumb = path.join(dir, 'thumb.jpg');
  await ffmpeg.thumbnail(a, thumb, 0.25);
  const thumbBytes = fs.readFileSync(thumb);
  assert(thumbBytes.length > 100, 'thumbnail is empty');
  assert.equal(thumbBytes[0], 0xff);
  assert.equal(thumbBytes[1], 0xd8);

  const scaled = path.join(dir, 'scaled.mp4');
  const scaledInfo = await ffmpeg.encodeClip(a, scaled, { height: 60, fps: 12 });
  assert.equal(scaledInfo.width, 106);
  assert.equal(scaledInfo.height, 60);
  assert.equal(scaledInfo.fps, 12);
  const probedScaled = await ffmpeg.probe(scaled);
  assert.equal(probedScaled.width, 106);
  assert.equal(probedScaled.height, 60);
  assert.equal(probedScaled.fps, 12);

  const fit = path.join(dir, 'fit.mp4');
  const fitInfo = await ffmpeg.fitToSize(a, fit, 0.05);
  const probedFit = await ffmpeg.probe(fit);
  assert(Math.abs(probedFit.duration - info.duration) < 0.25);
  assert(fs.statSync(fit).size > 0);
  assert(fitInfo.bytes > 0);

  const muxed = path.join(dir, 'muxed.mp4');
  await ffmpeg.mux(muted, tone, muxed);
  const muxedInfo = await ffmpeg.probe(muxed);
  assert.equal(muxedInfo.hasAudio, true);
  assert.equal(muxedInfo.width, 160);

  const montageOut = path.join(dir, 'montage.mp4');
  await ffmpeg.montage([a, b], montageOut, { fade: 0.1 });
  const montageInfo = await ffmpeg.probe(montageOut);
  assert.equal(montageInfo.width, 160);
  assert.equal(montageInfo.height, 90);
  assert(montageInfo.duration > 0.9 && montageInfo.duration < 1.8, `unexpected montage duration ${montageInfo.duration}`);
});
