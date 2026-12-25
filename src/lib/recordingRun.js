// Orchestrates one highlight recording run through the FragLight fork sidecar:
// build RecordingRequest -> handshake -> record.start -> map events/terminal -> finalize clips.
const fs = require('fs');
const os = require('os');
const path = require('path');
const ffmpegDefault = require('./ffmpeg');
const { clipKills } = require('./share');
const {
  RecordingEngineClient,
  buildRecordingRequest,
  resolveEnginePathInfo,
  assertEffectsV2Supported,
  assertCameraV2Supported,
  assertHudNoneSupported
} = require('./recordingEngine');
const { resolveJobPreset, readCustomPresets, cameraOfPreset } = require('./recordingPresets');

class Cancelled extends Error {
  constructor(message = 'Cancelled') {
    super(message);
    this.name = 'Cancelled';
  }
}

const secs = since => `${((Date.now() - since) / 1000).toFixed(1)} s`;

function safeName(s) {
  return String(s)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function movePath(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    fs.renameSync(src, dest);
  } catch (error) {
    if (error.code !== 'EXDEV') throw error;
    fs.cpSync(src, dest, { recursive: true });
    fs.rmSync(src, { recursive: true, force: true });
  }
}

async function finalizeJob({ job, partFiles, settings = {}, emit = () => {}, ffmpeg = ffmpegDefault, preset = null, camera = null }) {
  const out = settings.outputDir;
  if (!out) throw new Error('Output folder is not set.');
  if (!Array.isArray(partFiles) || !partFiles.length) throw new Error('No rendered clip parts were provided.');
  const resolvedPreset = preset || resolveJobPreset(job);
  const presetCamera = cameraOfPreset(resolvedPreset);
  const cameraPlan =
    camera && typeof camera === 'object' && !Array.isArray(camera) ? JSON.parse(JSON.stringify(camera)) : null;
  fs.mkdirSync(out, { recursive: true });
  const h = job.highlight || {};
  const date = new Date(job.demoDate).toISOString().slice(0, 10);
  const base = safeName(`${date} ${String(job.map || '').replace(/^de_/, '')} R${h.round} ${h.title || ''}`);
  let file = path.join(out, `${base}.mp4`);
  for (let n = 2; fs.existsSync(file); n++) file = path.join(out, `${base} (${n}).mp4`);

  try {
    await ffmpeg.concat(partFiles, file);
  } catch (error) {
    fs.rmSync(file, { force: true });
    throw error;
  }

  const video = job.video && typeof job.video === 'object' ? job.video : {};
  const mb = video.mb !== undefined ? video.mb : settings.targetMB || 0;
  const manual = video.height > 0 || video.fps > 0 || video.videoKbps > 0;
  let encoded;
  if (mb > 0 || manual) {
    const tmp = `${file}.fit.mp4`;
    emit({ step: manual ? `Encoding "${h.title}"…` : `Fitting "${h.title}" into ${mb} MB…` });
    try {
      const result = await ffmpeg.encodeClip(file, tmp, {
        mb,
        height: video.height,
        fps: video.fps,
        videoKbps: video.videoKbps,
        floor: { minHeight: settings.videoSize?.minHeight, minFps: settings.videoSize?.minFps }
      });
      fs.renameSync(tmp, file);
      encoded = result;
      if (result && !result.kept)
        emit({
          log:
            `${path.basename(file)}: ${(result.bytes / 1048576).toFixed(1)} MB at ${result.width}×${result.height} ` +
            `${result.fps} fps, ${(result.videoKbps / 1000).toFixed(1)} Mbps`
        });
    } catch (error) {
      fs.rmSync(tmp, { force: true });
      emit({ log: `Could not encode ${path.basename(file)}, kept full quality: ${error.message}` });
    }
  }

  const thumbDir = path.join(out, '.thumbs');
  fs.mkdirSync(thumbDir, { recursive: true });
  const thumb = path.join(thumbDir, `${path.basename(file, '.mp4')}.jpg`);
  const thumbAt = Math.min(2, Math.max(0, (Number.isFinite(h.duration) ? h.duration : 0) / 2));
  await Promise.resolve(ffmpeg.thumbnail(file, thumb, thumbAt)).catch(() => {});
  const probeResult = await Promise.resolve(ffmpeg.probe(file)).catch(() => ({ duration: h.duration }));
  const info = probeResult || {};
  const hlae = settings.hlae || {};
  const hlaeWidth = Number(hlae.width) || 1920;
  const hlaeHeight = Number(hlae.height) || 1080;
  const hlaeFps = Number(hlae.fps) || 60;
  const segments = Array.isArray(h.segments) ? h.segments : [];
  const highlightKills = Array.isArray(h.kills) ? h.kills : [];
  const clippedKills = clipKills({ segments, kills: highlightKills });
  const kills = clippedKills.map(k => ({
    t: Math.round(k.t * 100) / 100,
    victim: k.victim,
    weapon: k.weapon,
    headshot: k.headshot
  }));
  // Additive review metadata for editor handoff / provenance: existing fields stay unchanged, and
  // each field is only stored when it was actually present on the highlight view (never invented).
  const killTimeline = clippedKills.map(k => ({
    t: Math.round(k.t * 100) / 100,
    ...(Number.isFinite(k.tick) ? { tick: k.tick } : {}),
    victim: k.victim,
    weapon: k.weapon,
    headshot: k.headshot,
    ...(Array.isArray(k.flags) && k.flags.length ? { flags: [...k.flags] } : {})
  }));
  const reviewMeta = {};
  if (segments.length) reviewMeta.segments = segments.map(seg => ({ start: seg.start, end: seg.end }));
  if (h.actionWindow && typeof h.actionWindow === 'object' && !Array.isArray(h.actionWindow)) {
    reviewMeta.actionWindow = { ...h.actionWindow };
  }
  if (h.clipLimits && typeof h.clipLimits === 'object' && !Array.isArray(h.clipLimits)) {
    reviewMeta.clipLimits = { ...h.clipLimits };
  }
  if (Number.isFinite(h.tickrate)) reviewMeta.tickrate = h.tickrate;
  if (typeof h.primary === 'string' && h.primary) reviewMeta.primary = h.primary;
  if (Array.isArray(h.reasons)) {
    const reasons = h.reasons.filter(reason => typeof reason === 'string' && reason);
    if (reasons.length) reviewMeta.reasons = [...reasons];
  }
  if (h.evidence && typeof h.evidence === 'object' && !Array.isArray(h.evidence)) {
    try {
      reviewMeta.evidence = JSON.parse(JSON.stringify(h.evidence));
    } catch {}
  }
  if (typeof h.confidence === 'string' && h.confidence) reviewMeta.confidence = h.confidence;
  if (h.flagged === true) reviewMeta.flagged = true;
  if (Array.isArray(h.reviewFlags) && h.reviewFlags.length) {
    try {
      reviewMeta.reviewFlags = JSON.parse(JSON.stringify(h.reviewFlags));
    } catch {}
  }
  if (killTimeline.length) reviewMeta.killTimeline = killTimeline;

  return {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    kind: 'clip',
    file,
    thumb: fs.existsSync(thumb) ? thumb : null,
    title: h.title || '',
    tags: (Array.isArray(h.tags) ? h.tags : []).map(t => (typeof t === 'string' ? t : t?.label)).filter(Boolean),
    score: h.score,
    round: h.round,
    side: h.side,
    weapons: Array.isArray(h.weapons) ? h.weapons : [],
    killWeapons: highlightKills.map(k => k.weapon),
    map: job.map,
    player: job.player?.name || '',
    demo: job.demoPath ? path.basename(job.demoPath) : '',
    // which highlight this is, so the match view can mark it as already clipped
    demoId: job.demoId,
    steamid: job.player?.steamid || '',
    candidateId: h.id ?? h.candidateId ?? null,
    presetId: resolvedPreset.id,
    presetVersion: resolvedPreset.version,
    presetEffects: { ...resolvedPreset.effects },
    presetCamera,
    cameraPlan,
    matchDate: job.demoDate,
    duration: info.duration ?? h.duration,
    createdAt: Date.now(),
    width: info.width || encoded?.width || hlaeWidth,
    height: info.height || encoded?.height || hlaeHeight,
    fps: info.fps || encoded?.fps || hlaeFps,
    // kills with their time in the clip, for slow motion and the kill feed when exporting for sharing
    kills,
    ...reviewMeta
  };
}

class RecordingRun {
  constructor({ settings, env, emit = () => {}, paths = {}, client = null, ffmpegImpl = null } = {}) {
    this.settings = settings || {};
    this.env = env || {};
    this.emit = typeof emit === 'function' ? emit : () => {};
    this.paths = paths || {};
    this.providedClient = client || null;
    this.ffmpeg = ffmpegImpl || ffmpegDefault;
    this.client = null;
    this.clientClosed = false;
    this.cancelled = false;
    this.runId = null;
    this.workDir = null;
    this.preservedWorkDir = null;
    this.failures = [];
  }

  cancel() {
    this.cancelled = true;
    this._sendCancel();
  }

  // Explicit discard of a partially failed run's preserved work directory (parts/raw takes).
  discard() {
    const dir = this.preservedWorkDir || this.workDir;
    if (!dir) return false;
    this._cleanupWorkDir(dir, false);
    if (this.preservedWorkDir === dir) this.preservedWorkDir = null;
    if (this.workDir === dir) this.workDir = null;
    return true;
  }

  _sendCancel() {
    if (!this.client || !this.runId || this.client.exited) return;
    Promise.resolve(this.client.cancel(this.runId)).catch(() => {});
  }

  async _closeClient(client = this.client) {
    if (!client || this.clientClosed) return;
    this.clientClosed = true;
    // A client injected by the caller stays alive so it can be reused for the next run.
    if (client === this.providedClient) return;
    let shutdown;
    try {
      shutdown = Promise.resolve(client.shutdown()).catch(() => {});
    } catch {
      shutdown = Promise.resolve();
    }
    try {
      client.close();
    } catch {}
    await shutdown;
  }

  _preserveRaw(workDir) {
    const out = this.settings.outputDir;
    if (!out || !workDir) return;
    const retain = path.join(out, '_raw', this.runId);
    const rawDir = path.join(workDir, 'raw');
    if (fs.existsSync(rawDir)) {
      movePath(rawDir, retain);
    } else if (fs.existsSync(workDir)) {
      movePath(workDir, retain);
    }
  }

  _cleanupWorkDir(workDir, keepRaw) {
    if (!workDir) return;
    try {
      if (keepRaw) this._preserveRaw(workDir);
    } catch (error) {
      this.emit({ log: `Could not keep raw recording files: ${error.message}` });
    }
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {}
    if (this.ownWorkRoot && this.workRoot) {
      try {
        fs.rmdirSync(this.workRoot);
      } catch {}
    }
  }

  _mapDoneClips(request, jobs, params, resolvedPresets = []) {
    const results = Array.isArray(params?.clips) ? params.clips : [];
    let flatIndex = 0;
    return request.jobs.map((requestJob, jobIndex) => {
      const parts = [];
      const failed = [];
      for (const clip of requestJob.clips) {
        const index = flatIndex++;
        let found = results.find(r => r && r.jobId === requestJob.id && r.clipId === clip.id);
        if (!found)
          found = results.find(
            r =>
              r &&
              r.clipId === clip.id &&
              (r.jobId === undefined || r.jobId === null || r.jobId === requestJob.id)
          );
        if (!found) found = results.find(r => r && r.index === index);
        const label = `${requestJob.id}/${clip.id}`;
        if (!found) {
          failed.push({ jobId: requestJob.id, clipId: clip.id, index, reason: `Recording engine did not return ${label}.` });
          continue;
        }
        if (!found.file) {
          failed.push({
            jobId: requestJob.id,
            clipId: clip.id,
            index,
            file: null,
            reason: `Recording engine produced no file for ${label}.`
          });
          continue;
        }
        if (!fs.existsSync(found.file)) {
          failed.push({
            jobId: requestJob.id,
            clipId: clip.id,
            index,
            file: found.file,
            reason: `Recording engine reported a missing file for ${label}: ${found.file}`
          });
          continue;
        }
        parts.push({ ...found, clip });
      }
      return {
        job: jobs[jobIndex],
        parts,
        failed,
        preset: resolvedPresets[jobIndex] || resolveJobPreset(jobs[jobIndex])
      };
    });
  }

  async run(jobs) {
    if (!Array.isArray(jobs) || !jobs.length) throw new Error('Nothing to record.');
    const started = Date.now();
    let workDir = null;
    let client = null;
    let unsubscribe = null;
    let preserveWorkDir = false;
    let fullSuccess = false;
    const failures = [];
    const seenWarnings = new Set();
    this.failures = failures;
    this.preservedWorkDir = null;
    try {
      this.runId = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const workRoot = this.paths.workRoot || path.join(this.settings.outputDir || os.tmpdir(), '.fraglight-work');
      this.workRoot = workRoot;
      this.ownWorkRoot = !this.paths.workRoot;
      fs.mkdirSync(workRoot, { recursive: true });
      workDir = this.workDir = fs.mkdtempSync(path.join(workRoot, 'run-'));

      const ffmpegPath = this.paths.ffmpegPath || (this.ffmpeg.path && this.ffmpeg.path !== 'ffmpeg' ? this.ffmpeg.path : '');
      const hlaeDir = this.paths.hlaeDir || this.settings.hlae?.path || '';
      const hlaeExe = this.paths.hlaeExe || (hlaeDir ? path.join(hlaeDir, 'HLAE.exe') : '');
      const cs2Dir = this.paths.cs2Dir || this.env.cs2Dir;
      const csgoDir = this.paths.csgoDir || this.env.csgoDir;
      const customPresets = Array.isArray(this.paths.customPresets)
        ? this.paths.customPresets
        : this.paths.presetDir
          ? readCustomPresets({ dir: this.paths.presetDir })
          : [];
      const resolvedPresets = jobs.map(job => resolveJobPreset(job, { customPresets }));
      const request = buildRecordingRequest({
        jobs,
        settings: {
          ...this.settings,
          hlae: { ...(this.settings.hlae || {}), path: hlaeDir }
        },
        ctx: {
          runId: this.runId,
          workDir,
          hlaeDir,
          hlaeExe,
          cs2Dir,
          csgoDir,
          ffmpegPath,
          node: this.paths.node,
          options: this.paths.options,
          customPresets
        }
      });

      if (this.providedClient) {
        client = this.providedClient;
      } else {
        const engineInfo = this.paths.enginePath
          ? { path: this.paths.enginePath, source: 'paths.enginePath' }
          : resolveEnginePathInfo({
              settings: this.settings,
              env: this.env,
              resourcesPath: this.paths.resourcesPath,
              repoRoot: this.paths.repoRoot
            });
        if (!engineInfo.path) throw new Error(engineInfo.error || 'Recording engine was not found.');
        client = new RecordingEngineClient(engineInfo.path, {
          args: this.paths.engineArgs || [],
          env: this.paths.engineEnv,
          spawnImpl: this.paths.spawnImpl,
          log: message => this.emit({ log: message })
        });
      }
      this.client = client;

      let resolveTerminal;
      const terminal = new Promise(resolve => {
        resolveTerminal = resolve;
      });
      const emitWarning = warning => {
        const text = typeof warning === 'string' ? warning : warning?.message || JSON.stringify(warning);
        if (seenWarnings.has(text)) return;
        seenWarnings.add(text);
        this.emit({ log: `Warning: ${text}` });
      };
      unsubscribe = client.onEvent(message => {
        const params = message.params || {};
        const runId = params.runId ?? message.runId;
        if (runId && runId !== this.runId) return;
        if (message.event === 'record.progress') {
          const update = {};
          if (params.step !== undefined) update.step = params.step;
          if (params.progress !== undefined) update.progress = params.progress;
          if (params.clipIndex !== undefined) update.clipIndex = params.clipIndex;
          if (Object.keys(update).length) this.emit(update);
        } else if (message.event === 'record.log') {
          if (params.message !== undefined) this.emit({ log: String(params.message) });
        } else if (message.event === 'record.warning') {
          emitWarning(params.message ?? '');
        } else if (
          message.event === 'record.done' ||
          message.event === 'record.error' ||
          message.event === 'record.cancelled'
        ) {
          resolveTerminal({ event: message.event, params });
        }
      });

      const closed = client.closed && typeof client.closed.then === 'function'
        ? client.closed.then(info => ({ closed: true, info }))
        : new Promise(() => {});

      let outcome;
      try {
        if (this.cancelled) throw new Cancelled('Cancelled');
        const hello = await client.hello();
        if (hello && hello.protocol !== undefined && Number(hello.protocol) !== 1)
          throw new Error(`Unsupported recording engine protocol: ${hello.protocol}`);
        assertEffectsV2Supported(request, hello);
        assertCameraV2Supported(request, hello);
        assertHudNoneSupported(request, hello);
        if (this.cancelled) throw new Cancelled('Cancelled');
        const startedResult = await client.recordStart(request);
        if (startedResult?.runId) this.runId = String(startedResult.runId);
        if (this.cancelled) this._sendCancel();
        outcome = await Promise.race([terminal, closed]);
      } finally {
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
        await this._closeClient(client);
      }

      if (outcome.closed) {
        const info = outcome.info || {};
        if (this.cancelled) throw new Cancelled('Cancelled');
        const detail = info.error?.message
          ? info.error.message
          : info.code !== null && info.code !== undefined
            ? `exit code ${info.code}`
            : info.signal
              ? `signal ${info.signal}`
              : 'process closed';
        throw new Error(`Recording engine exited before finishing (${detail}).`);
      }

      const { event, params } = outcome;
      if (event === 'record.cancelled') throw new Cancelled(params.message || 'Cancelled');
      if (event === 'record.error') {
        if (params.cancelled) throw new Cancelled(params.message || 'Cancelled');
        throw new Error(params.message || 'Recording engine failed.');
      }

      for (const warning of Array.isArray(params.warnings) ? params.warnings : []) emitWarning(warning);
      const mapped = this._mapDoneClips(request, jobs, params, resolvedPresets);
      const clips = [];
      const recordFailure = failure => {
        failures.push(failure);
        preserveWorkDir = true;
        const label = failure.clipId ? `${failure.jobId}/${failure.clipId}` : failure.jobId;
        this.emit({ log: `Failed clip ${label}: ${failure.reason}` });
      };
      for (let i = 0; i < mapped.length; i++) {
        if (this.cancelled) throw new Cancelled('Cancelled');
        const entry = mapped[i];
        if (entry.failed.length) {
          // A job with a missing part cannot be assembled into one clip; keep its valid parts in
          // the preserved work directory and report each failed clip distinctly.
          for (const failure of entry.failed) recordFailure({ ...failure, jobId: entry.requestJob?.id || `job-${i + 1}` });
          continue;
        }
        const { job, parts, preset } = entry;
        const sidecarCamera =
          parts.map(part => part.camera).find(item => item && typeof item === 'object' && !Array.isArray(item)) || null;
        this.emit({ step: `Processing clip ${i + 1}/${mapped.length}…`, progress: 0.99 });
        try {
          clips.push(
            await finalizeJob({
              job,
              partFiles: parts.map(part => part.file),
              preset,
              camera: sidecarCamera,
              settings: this.settings,
              emit: update => this.emit(update),
              ffmpeg: this.ffmpeg
            })
          );
        } catch (error) {
          if (error instanceof Cancelled) throw error;
          const label = parts.map(part => `${part.jobId || `job-${i + 1}`}/${part.clipId || part.clip?.id || '?'}`)[0];
          const [jobId, clipId] = label.includes('/') ? label.split('/') : [`job-${i + 1}`, label];
          recordFailure({ jobId, clipId, reason: error.message || String(error), error });
        }
      }
      if (failures.length) {
        const validParts = mapped.reduce((sum, entry) => sum + (entry.parts?.length || 0), 0);
        this.emit({
          log: `Recording finished with ${failures.length} failed clip${failures.length === 1 ? '' : 's'}; kept work files at ${workDir}${validParts ? ` (${validParts} rendered part${validParts === 1 ? '' : 's'} preserved)` : ''}`
        });
        if (!clips.length) {
          const error = new Error(failures.map(item => item.reason).join(' '));
          error.failures = failures;
          error.workDir = preserveWorkDir ? workDir : null;
          throw error;
        }
      } else {
        fullSuccess = true;
        this.emit({ log: `All done in ${secs(started)}` });
      }
      return clips;
    } finally {
      if (unsubscribe) unsubscribe();
      if (client && this.client) await this._closeClient(client).catch(() => {});
      if (preserveWorkDir && workDir) {
        this.preservedWorkDir = workDir;
      } else {
        this._cleanupWorkDir(workDir, fullSuccess && !!this.settings.keepRaw);
      }
      this.client = null;
      this.workDir = preserveWorkDir ? workDir : null;
    }
  }
}

function runRecording(options = {}) {
  const controller = new RecordingRun(options);
  controller.done = controller.run(options.jobs);
  return controller;
}

module.exports = { RecordingRun, runRecording, Cancelled, finalizeJob, safeName };
