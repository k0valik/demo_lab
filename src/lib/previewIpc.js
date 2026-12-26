'use strict';

const { geometryDirFor } = require('./runtimePaths');
// Local read-only preview plan IPC handler (extracted from main.js). Never launches CS2/HLAE/recording.

function registerPreviewIpc(ctx) {
  const {
    handle,
    fs,
    path,
    app,
    s,
    store,
    ClipTiming,
    ClipPreviewMap,
    buildRecordingJob,
    readCustomPresets,
    resolvePreset,
    matchDate,
    demoData,
    candidatePoolOf,
    replayPayload
  } = ctx;

  // Local animated clip-preview look-ahead. Read-only: builds the same recording job/anchor metadata
  // the recorder would send, plus the cached replay track, and never launches CS2/HLAE or recording.
  handle('preview:plan', async ({ item, preset, clipTiming } = {}) => {
    if (!item || typeof item !== 'object') throw new Error('A queued highlight is required.');
    const demoPath = typeof item.demoPath === 'string' && item.demoPath ? item.demoPath : item.demo?.path;
    if (typeof demoPath !== 'string' || !demoPath) throw new Error('This highlight has no demo file.');
    const { core: data, events } = await demoData(demoPath);
    const pool = await candidatePoolOf(demoPath, data);
    const candidateId = item.candidateId ?? item.highlight?.candidateId ?? item.highlight?.id;
    const raw = pool.find(c => c.id === candidateId);
    if (!raw) throw new Error('A queued highlight changed or is no longer available. Refresh Highlights and select it again.');
    const demoId = store.idOf(demoPath);
    const customPresets = readCustomPresets({ dir: app.getPath('userData') });
    const presetRef =
      preset !== undefined && preset !== null
        ? preset
        : item.preset !== undefined && item.preset !== null
          ? item.preset
          : item.presetId !== undefined && item.presetId !== null
            ? item.presetId
            : item.highlight?.preset !== undefined && item.highlight?.preset !== null
              ? item.highlight.preset
              : item.highlight?.presetId;
    const resolvedPreset = resolvePreset(presetRef, { customPresets });
    const { player, highlight, recordingMetadata } = buildRecordingJob({
      item: { ...item, demoPath },
      data,
      events,
      raw,
      clipTiming: ClipTiming.normalize(clipTiming ?? s().clipTiming),
      preset: resolvedPreset,
      demoId,
      demoDate: matchDate(demoPath, fs.statSync(demoPath)),
      customPresets,
      geometryDir: geometryDirFor({ userData: app.getPath('userData') })
    });
    const replay = await replayPayload(demoPath);
    const mapLoad = ClipPreviewMap.loadLocalMapBlockout({
      mapName: replay.map || data.map || '',
      mapsRoot: path.join(app.getPath('userData'), 'maps3d')
    });
    const mapSource = {
      status: mapLoad.status,
      mapName: mapLoad.mapName ?? null,
      code: mapLoad.code ?? null,
      message: mapLoad.message || '',
      format: mapLoad.format ?? null,
      stats: mapLoad.stats || null
    };
    return {
      replay,
      highlight,
      player,
      recordingMetadata,
      preset: resolvedPreset,
      demoPath,
      mapSource,
      mapBlockout: mapLoad.ok ? mapLoad.blockout : null
    };
  });


}

module.exports = { registerPreviewIpc };
