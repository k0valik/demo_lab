// Minimal fake FragLight sidecar used by tests: newline-delimited JSON over stdio.
// Usage: node fake-recording-engine.js [happy|error|cancelled-error|cancel|malformed|chunked|
//   exit-on-hello|exit-on-record|exit-after-start|missing-file|start-error|stderr|assets]
const fs = require('fs');
const path = require('path');

const scenario = process.argv[2] || 'happy';

function send(payload, callback) {
  const line = `${JSON.stringify(payload)}\n`;
  if (callback) process.stdout.write(line, callback);
  else process.stdout.write(line);
}

function ok(id, result = {}) {
  send({ id, ok: true, result });
}

function fail(id, code, message) {
  send({ id, ok: false, error: { code, message } });
}

let activeRun = null;
let cancelEmitted = false;
let started = false;

function partsFor(request) {
  if (!request.workDir) return [];
  const dir = path.join(request.workDir, 'parts');
  fs.mkdirSync(dir, { recursive: true });
  const clips = [];
  let index = 0;
  let camera = null;
  if (process.env.FAKE_ENGINE_CAMERA) {
    try {
      camera = JSON.parse(process.env.FAKE_ENGINE_CAMERA);
    } catch {}
  }
  for (const job of request.jobs || []) {
    for (const clip of job.clips || []) {
      const file = path.join(dir, `part_${index}.mp4`);
      fs.writeFileSync(file, `part:${job.id}:${clip.id}`);
      const result = { jobId: job.id, clipId: clip.id, index, file };
      if (camera) result.camera = camera;
      clips.push(result);
      index++;
    }
  }
  if (request.options?.keepRaw) {
    const raw = path.join(request.workDir, 'raw', 'take_00');
    fs.mkdirSync(raw, { recursive: true });
    fs.writeFileSync(path.join(raw, 'take.txt'), 'raw take');
  }
  return clips;
}

function fakeAssetStatus(params = {}) {
  const assetsDir = params.assetsDir || '/userdata/cs2-demolab';
  const managedHlae = path.join(assetsDir, 'hlae');
  const managedFfmpeg = path.join(assetsDir, 'ffmpeg', 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  const hlaeDir = params.hlaeDir || managedHlae;
  const ffmpegPath = params.ffmpegPath || managedFfmpeg;
  const hlaeSource = params.hlaeDir && path.resolve(params.hlaeDir) !== path.resolve(managedHlae) ? 'custom' : 'managed';
  const ffmpegSource = params.ffmpegPath && path.resolve(params.ffmpegPath) !== path.resolve(managedFfmpeg) ? 'custom' : 'managed';
  return {
    assetsDir,
    hlae: {
      dir: hlaeDir,
      path: path.join(hlaeDir, 'HLAE.exe'),
      installed: true,
      version: 'v2.193.2',
      source: hlaeSource,
      usable: true
    },
    ffmpeg: {
      path: ffmpegPath,
      installed: true,
      version: 'N-130505-g065ec55e1d',
      source: ffmpegSource,
      usable: true
    },
    pov: { available: true, path: path.join(assetsDir, 'pov', 'AfxHookSource2.dll') }
  };
}

function targetFor(params, asset) {
  if (params.targets && typeof params.targets === 'object' && params.targets[asset]) return params.targets[asset];
  if ((params.asset || 'all') === asset && params.target && typeof params.target === 'object') return params.target;
  return null;
}

function missingTarget(params, asset) {
  const wanted = asset === 'all' ? ['hlae', 'ffmpeg'] : [asset];
  for (const name of wanted) {
    if (!targetFor(params, name)) return `assets request for ${name} requires a vetted target (target or targets.${name})`;
  }
  if (asset === 'all' && params.target) return 'target is only valid for a single asset; use targets for "all"';
  return null;
}

function fakeAssetCheck(params = {}) {
  const asset = params.asset || 'all';
  const hlaeTarget = targetFor(params, 'hlae') || {};
  const ffmpegTarget = targetFor(params, 'ffmpeg') || {};
  const hlae = {
    current: 'v2.193.1',
    latest: hlaeTarget.version || 'v2.193.2',
    updateAvailable: true,
    url: hlaeTarget.url || 'https://github.com/advancedfx/advancedfx/releases/download/v2.193.2/hlae_2_193_2.zip',
    sha256: hlaeTarget.sha256 || '44eec643c4abbe2965b17a0b5e0a9afce5cb77f437b1907a5dd359c021e0dd86',
    size: hlaeTarget.size || 9137061,
    verifiedBy: 'vetted_target'
  };
  const ffmpeg = {
    current: 'N-130504-g0000000',
    latest: ffmpegTarget.version || 'N-130505-g065ec55e1d',
    updateAvailable: true,
    url: ffmpegTarget.url || 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-21-12-44/ffmpeg-N-130505-g065ec55e1d-win64-gpl-shared.zip',
    sha256: ffmpegTarget.sha256 || '81085b0f9ab1bebfa9cb4431d81a3843213ceac813d132cb05ac94510ae26117',
    size: ffmpegTarget.size || 92959975,
    verifiedBy: 'vetted_target'
  };
  const result = {};
  if (asset === 'all' || asset === 'hlae') result.hlae = hlae;
  if (asset === 'all' || asset === 'ffmpeg') result.ffmpeg = ffmpeg;
  return result;
}

function parseEnvJson(name, fallback) {
  if (!process.env[name]) return fallback;
  try {
    return JSON.parse(process.env[name]);
  } catch {
    return fallback;
  }
}

function emitCancelled() {
  if (!activeRun || cancelEmitted) return;
  cancelEmitted = true;
  send({
    event: 'record.cancelled',
    params: { runId: activeRun.runId, message: 'render stopped' }
  });
}

function startEvents(request, id) {
  const runId = request.runId;
  if (scenario === 'exit-on-record') {
    process.exit(9);
    return;
  }
  if (scenario === 'start-error') {
    fail(id, 'invalid_request', 'bad request');
    return;
  }
  activeRun = { runId, request };
  cancelEmitted = false;
  ok(id, { runId });
  if (scenario === 'exit-after-start') {
    setTimeout(() => process.exit(9), 10);
    return;
  }
  const events = () => {
    if (process.env.FAKE_ENGINE_STDERR === '1') process.stderr.write('fake engine stderr line\n');
    send({ event: 'record.progress', params: { runId, step: 'Recording 1/1: Round 1 – test', progress: 0.4, clipIndex: 0 } });
    send({ event: 'record.log', params: { runId, message: 'POV target: test' } });
    send({ event: 'record.warning', params: { runId, message: 'test warning' } });
    if (scenario === 'error') {
      send({ event: 'record.error', params: { runId, message: 'render failed', cancelled: false } });
      return;
    }
    if (scenario === 'cancelled-error') {
      send({ event: 'record.error', params: { runId, message: 'engine stopped', cancelled: true } });
      return;
    }
    if (scenario === 'cancel') return; // wait for record.cancel
    if (scenario === 'missing-file') {
      const clips = partsFor(request);
      if (clips.length) clips[clips.length - 1].file = path.join(request.workDir, 'parts', 'missing.mp4');
      send({ event: 'record.done', params: { runId, clips, warnings: [] } });
      return;
    }
    if (scenario === 'partial-missing' || scenario === 'partial-missing-path') {
      const clips = partsFor(request);
      if (clips.length > 1) {
        if (scenario === 'partial-missing') clips[0].file = null;
        else {
          const missing = path.join(request.workDir, 'parts', 'missing-0.mp4');
          if (clips[0].file) fs.rmSync(clips[0].file, { force: true });
          clips[0].file = missing;
        }
      } else if (clips.length) {
        clips[0].file = null;
      }
      send({ event: 'record.done', params: { runId, clips, warnings: [] } });
      return;
    }
    if (scenario === 'duplicate-warning') {
      send({ event: 'record.warning', params: { runId, message: 'duplicate warning' } });
      send({ event: 'record.warning', params: { runId, message: 'duplicate warning' } });
      send({
        event: 'record.done',
        params: {
          runId,
          clips: partsFor(request),
          warnings: ['duplicate warning', 'tail skipped', { message: 'hud fallback' }]
        }
      });
      return;
    }
    if (scenario === 'done-warning') {
      send({
        event: 'record.done',
        params: { runId, clips: partsFor(request), warnings: ['tail skipped', { message: 'hud fallback' }] }
      });
      return;
    }
    send({ event: 'record.done', params: { runId, clips: partsFor(request), warnings: [] } });
  };
  setTimeout(events, 5);
}

process.stdin.setEncoding('utf8');
let buffer = '';
process.stdin.on('data', chunk => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (line) handleLine(line);
  }
});
process.stdin.on('end', () => process.exit(0));

function handleLine(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params = {} } = message;
  if (scenario === 'silent') return;
  if (scenario === 'silent-after-hello' && method !== 'hello') return;
  if (method === 'hello') {
    if (scenario === 'exit-on-hello') {
      process.exit(7);
      return;
    }
    if (scenario === 'malformed') {
      process.stdout.write('this is not json\n');
    }
    if (scenario === 'stderr' || process.env.FAKE_ENGINE_STDERR === '1') process.stderr.write('fake engine stderr line\n');
    const features = ['record', 'autoStart', 'pov-target'];
    if (process.env.FAKE_ENGINE_NO_ASSETS !== '1') features.push('assets');
    if (process.env.FAKE_ENGINE_NO_EFFECTS_V2 !== '1') features.push('effects.v2');
    if (process.env.FAKE_ENGINE_NO_CAMERA_V2 !== '1') features.push('camera.v2');
    if (process.env.FAKE_ENGINE_NO_HUD_NONE !== '1') features.push('hud.none');
    const result = {
      protocol: 1,
      engine: 'fraglight-sidecar',
      version: '0.28.0',
      features
    };
    if (scenario === 'chunked') {
      const text = `${JSON.stringify({ id, ok: true, result })}\n`;
      process.stdout.write(text.slice(0, 11));
      setTimeout(() => process.stdout.write(text.slice(11)), 10);
      return;
    }
    ok(id, result);
    return;
  }
  if (method === 'record.start') {
    if (process.env.FAKE_ENGINE_DUMP) {
      fs.mkdirSync(path.dirname(process.env.FAKE_ENGINE_DUMP), { recursive: true });
      fs.writeFileSync(process.env.FAKE_ENGINE_DUMP, JSON.stringify(params));
    }
    startEvents(params, id);
    return;
  }
  if (method === 'record.cancel') {
    ok(id, {});
    if (scenario === 'cancel') setTimeout(emitCancelled, 5);
    return;
  }
  if (method === 'assets.status' || method === 'assets.check' || method === 'assets.update') {
    if (process.env.FAKE_ENGINE_ASSET_DUMP) {
      fs.mkdirSync(path.dirname(process.env.FAKE_ENGINE_ASSET_DUMP), { recursive: true });
      fs.writeFileSync(process.env.FAKE_ENGINE_ASSET_DUMP, JSON.stringify({ method, params }));
    }
  }
  if (method === 'assets.status') {
    if (process.env.FAKE_ENGINE_ASSETS_FAIL === 'status') {
      fail(id, 'assets_failed', 'status failed');
      return;
    }
    const result = parseEnvJson('FAKE_ENGINE_ASSETS_STATUS', fakeAssetStatus(params));
    ok(id, result);
    return;
  }
  if (method === 'assets.check') {
    const targetError = missingTarget(params, params.asset || 'all');
    if (targetError) {
      fail(id, 'invalid_request', targetError);
      return;
    }
    if (process.env.FAKE_ENGINE_ASSETS_FAIL === 'check') {
      fail(id, 'assets_failed', 'check failed');
      return;
    }
    const result = parseEnvJson('FAKE_ENGINE_ASSETS_CHECK', fakeAssetCheck(params));
    ok(id, result);
    return;
  }
  if (method === 'assets.update') {
    const targetError = missingTarget(params, params.asset || 'all');
    if (targetError) {
      fail(id, 'invalid_request', targetError);
      return;
    }
    if (process.env.FAKE_ENGINE_ASSETS_FAIL === 'update') {
      send({ event: 'assets.log', params: { asset: params.asset || 'all', message: 'update failed: fake update error' } });
      fail(id, 'asset_update_failed', 'fake update error');
      return;
    }
    const asset = params.asset || 'all';
    send({
      event: 'assets.log',
      params: {
        asset,
        message: `updating asset(s): ${asset} (assetsDir=${params.assetsDir || '<default>'})`
      }
    });
    send({
      event: 'assets.progress',
      params: { asset, step: 'download', done: 1, total: 4, progress: 0.25 }
    });
    send({
      event: 'assets.progress',
      params: { asset, step: 'verify', done: 2, total: 4, progress: 0.5 }
    });
    const status = fakeAssetStatus(params);
    const requested = asset === 'all' ? ['hlae', 'ffmpeg'] : [asset];
    const skip = process.env.FAKE_ENGINE_ASSETS_UPDATE_SKIP === '1';
    const managed = {
      hlaeDir: path.join(status.assetsDir, 'hlae'),
      hlaePath: path.join(status.assetsDir, 'hlae', 'HLAE.exe'),
      hlaeVersion: 'v2.193.2',
      ffmpegPath: path.join(status.assetsDir, 'ffmpeg', 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'),
      ffmpegVersion: 'N-130505-g065ec55e1d'
    };
    const result = parseEnvJson('FAKE_ENGINE_ASSETS_UPDATE_RESULT', {
      ...status,
      updated: skip ? [] : requested,
      skipped: skip ? requested : [],
      managed
    });
    ok(id, result);
    return;
  }
  if (method === 'shutdown') {
    send({ id, ok: true, result: {} }, () => process.exit(0));
    return;
  }
  fail(id, 'unknown_method', `Unknown method: ${method}`);
}
