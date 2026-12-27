'use strict';

const { geometryDirFor } = require('./runtimePaths');
// Recording start/cancel + preset catalog IPC handlers (extracted from main.js). CS2 ownership guard
// ordering, awaited viewer-session stop and recording helper plumbing are preserved verbatim.

function registerRecordingIpc(ctx) {
  const {
    handle,
    fs,
    path,
    app,
    s,
    log,
    send,
    ffmpeg,
    hlae,
    hlaeDir,
    store,
    library,
    presetCatalog,
    ClipTiming,
    runRecording,
    buildRecordingJob,
    readCustomPresets,
    resolveRecordingHelperInfo,
    matchDate,
    parseDemo,
    candidatePoolOf,
    outputDir,
    requireCapability,
    cs2Ownership,
    sessions,
    downloader,
    trMain,
    Cancelled,
    repoRoot,
    getRecorder,
    setRecorder,
    getEnv,
    getTraining,
    getWatching,
    getFfmpegFound
  } = ctx;

  handle('record:start', async (items, steamid, opts = {}) => {
    requireCapability('recording', 'Recording with HLAE is only supported on Windows.');
    if (getRecorder()) throw new Error('A recording is already running.');
    if (getTraining() || cs2Ownership.is('training') || cs2Ownership.is('scenarioRecord'))
      throw new Error('A training session is already running.');
    if (getWatching()) throw new Error('CS2 is still opening a demo for watching. Try again in a moment.');
    if (!cs2Ownership.canClaim('recording'))
      throw new Error('CS2 is still busy with the previous request. Wait a moment.');
    cs2Ownership.claim('recording');
    let keepOwner = false;
    try {
      // Await the Watch/Practice HLAE session stop before the sidecar launches its own; the sidecar
      // still sends closeRunningCs2 as a backstop.
      try {
        await sessions.stop({ timeoutMs: 1500 });
      } catch (e) {
        log('record: stop viewer session failed', e.message);
      }
      // Never let CS2 start while the Steam helper is pretending to be CS2.
      while (downloader.checking) await new Promise(r => setTimeout(r, 500));
      if (!getEnv().csgoDir) throw new Error('CS2 installation not found. Set it in Settings.');
      if (!getFfmpegFound()) {
        const managedFfmpeg = path.join(
          app.getPath('userData'),
          'ffmpeg',
          'bin',
          process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
        );
        throw new Error(
          `FFMPEG_MISSING: FFmpeg is not installed or incomplete in ${managedFfmpeg}. Click "Install recording components" in Settings → Dependencies or the recording prompt to install the pinned FFmpeg build.`
        );
      }
      const missing = hlae.missingFiles(hlaeDir());
      if (missing.length) {
        let listing = '';
        try {
          listing = fs.readdirSync(hlaeDir()).length + ' entries';
        } catch (e) {
          listing = e.code;
        }
        log('HLAE check failed in', hlaeDir(), '- missing/unreadable:', missing.join(', '), '- folder:', listing);
        throw new Error(
          `HLAE_MISSING: HLAE is not installed or incomplete in ${hlaeDir()} (missing or unreadable: ${missing.join(', ')}). If it was installed before, an antivirus may have removed or locked it. Click "Install recording components" in Settings → Dependencies or the recording prompt to install the pinned HLAE build.`
        );
      }

      const clipTiming = ClipTiming.normalize(opts.clipTiming ?? s().clipTiming);
      log(`record: clip timing ${clipTiming.beforeSec}s before / ${clipTiming.afterSec}s after`);
      const customPresets = readCustomPresets({ dir: app.getPath('userData') });
      const cachedGeometryDir = geometryDirFor({ userData: app.getPath('userData') });
      const jobs = [];
      for (const it of items) {
        const preset =
          it.preset !== undefined && it.preset !== null
            ? it.preset
            : it.presetId !== undefined && it.presetId !== null
              ? it.presetId
              : it.highlight?.preset !== undefined && it.highlight?.preset !== null
                ? it.highlight.preset
                : it.highlight?.presetId;
        const data = await parseDemo(it.demoPath);
        const pool = await candidatePoolOf(it.demoPath, data);
        const raw = pool.find(c => c.id === it.candidateId);
        if (!raw) throw new Error('A queued highlight changed or is no longer available. Refresh Highlights and select it again.');
        const demoId = store.idOf(it.demoPath);
        const events = store.readEvents(demoId);
        const { job, player } = buildRecordingJob({
          item: it,
          data,
          events,
          raw,
          clipTiming,
          preset,
          demoId,
          demoDate: matchDate(it.demoPath, fs.statSync(it.demoPath)),
          customPresets,
          geometryDir: cachedGeometryDir
        });
        log(
          `record: POV target ${player.name || '?'} (${player.steamid || '?'})` +
            (player.slot ? ` slot ${player.slot}` : ' no numeric slot - name fallback')
        );
        jobs.push(job);
      }
      if (!jobs.length) throw new Error('Nothing to record.');

      const helperInfo = resolveRecordingHelperInfo({
        settings: s(),
        resourcesPath: process.resourcesPath,
        repoRoot,
        env: getEnv(),
        platform: process.platform
      });
      const recordingHelper = helperInfo.helper;
      if (recordingHelper) {
        log(`record: recording helper ${recordingHelper.nodePath} (${recordingHelper.source})`);
      } else {
        log('recording helper not found; hud:"match"/keys will warn and fall back');
      }

      const rec = runRecording({
        jobs,
        settings: { ...s(), outputDir: outputDir(), hlae: { ...s().hlae, path: hlaeDir() }, targetMB: +opts.mb || 0 },
        env: getEnv(),
        emit: u => send('record:update', u),
        paths: {
          ffmpegPath: getFfmpegFound(),
          hlaeDir: hlaeDir(),
          resourcesPath: process.resourcesPath,
          presetDir: app.getPath('userData'),
          customPresets,
          node: recordingHelper ? { path: recordingHelper.nodePath, parserDir: recordingHelper.parserDir } : undefined
        }
      });
      const r = rec;
      setRecorder(rec);
      send('record:update', { state: 'running', total: jobs.length, step: 'Starting…', progress: 0 });
      r.done
        .then(clips => {
          const lib = library();
          clips.forEach(c => lib.add(c));
          send('record:update', {
            state: 'done',
            clips: clips.length,
            progress: 1,
            step: `Done – ${clips.length} clip${clips.length === 1 ? '' : 's'} saved`
          });
        })
        .catch(err => {
          const localizedCodes = new Set(['EFFECTS_V2_UNSUPPORTED', 'CAMERA_V2_UNSUPPORTED', 'HUD_NONE_UNSUPPORTED']);
          const message = err && localizedCodes.has(err.code) ? trMain(err.message) : err?.message || String(err);
          send(
            'record:update',
            err instanceof Cancelled ? { state: 'cancelled', step: 'Cancelled' } : { state: 'error', error: message, step: 'Failed' }
          );
        })
        .finally(() => {
          setRecorder(null);
          cs2Ownership.release('recording');
        });
      keepOwner = true;
      return { started: true, count: jobs.length };
    } finally {
      if (!keepOwner) cs2Ownership.release('recording');
    }
  });

  handle('record:cancel', () => {
    getRecorder()?.cancel();
    return true;
  });

  // Declarative camera/effect preset catalog for the Highlight studio recording director. Built-ins
  // are defined in code and read-only; custom presets live in <userData>/camera-presets.json.
  handle('presets:list', () => presetCatalog.listCatalog({ dir: app.getPath('userData') }));
  handle('presets:save', preset => presetCatalog.savePreset(preset, { dir: app.getPath('userData') }));
  handle('presets:delete', id => presetCatalog.deletePreset(id, { dir: app.getPath('userData') }));


}

module.exports = { registerRecordingIpc };
