// Minimal fake FragLight sidecar used by tests: newline-delimited JSON over stdio.
// Usage: node fake-recording-engine.js [happy|error|cancelled-error|cancel|malformed|chunked|
//   exit-on-hello|exit-on-record|exit-after-start|missing-file|start-error|stderr]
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
  if (method === 'hello') {
    if (scenario === 'exit-on-hello') {
      process.exit(7);
      return;
    }
    if (scenario === 'malformed') {
      process.stdout.write('this is not json\n');
    }
    if (scenario === 'stderr' || process.env.FAKE_ENGINE_STDERR === '1') process.stderr.write('fake engine stderr line\n');
    const result = {
      protocol: 1,
      engine: 'fraglight-sidecar',
      version: '0.28.0',
      features: ['record', 'autoStart', 'pov-target']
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
  if (method === 'shutdown') {
    send({ id, ok: true, result: {} }, () => process.exit(0));
    return;
  }
  fail(id, 'unknown_method', `Unknown method: ${method}`);
}
