// Pure conversion from a queued Highlight studio item + cached demo facts to a DemoLab recording
// job for the FragLight sidecar. Extracted from main's `record:start` loop so the preset/video
// plumbing and request-metadata enrichment can be tested without Electron or a parsed demo file.
const { rankForStack, toHighlightView } = require('./highlightAnalysis');
const { resolvePlayerIdentity } = require('./playerIdentity');
const { buildRecordingMetadata } = require('./recordingMetadata');
const { resolvePreset } = require('./recordingPresets');
const { needsCameraAnchors, extractCameraAnchors } = require('./recordingAnchors');

function buildRecordingJob({
  item,
  data,
  events = null,
  raw,
  clipTiming = null,
  preset = null,
  demoId = null,
  demoDate = null,
  customPresets = [],
  geometryDir = null
} = {}) {
  if (!item || typeof item !== 'object') throw new Error('A queued highlight is required.');
  if (!data || typeof data !== 'object') throw new Error('Demo facts are required.');
  if (!raw || typeof raw !== 'object') throw new Error('A candidate is required.');
  const ranked = rankForStack([raw], null);
  const highlight = toHighlightView(ranked[0], { tickrate: data.tickrate || 64, clipTiming });
  const identity = resolvePlayerIdentity(
    data,
    { steamid: raw.player.steamid, name: raw.player.name },
    highlight.round
  );
  const player = {
    steamid: raw.player.steamid,
    name: identity?.name || raw.player.name,
    accountId: identity?.accountId || null,
    userId: identity?.userId ?? null,
    slot: identity?.slot ?? null
  };
  const recordingMetadata = buildRecordingMetadata({ core: data, events, highlight, player });
  const resolvedPreset = resolvePreset(preset, { customPresets });
  if (recordingMetadata && needsCameraAnchors(resolvedPreset)) {
    // Anchor extraction is optional: parser failures/unsupported properties leave cameraAnchors
    // absent and the sidecar falls back to POV with a warning instead of failing recording.
    try {
      const anchors = extractCameraAnchors({
        file: item.demoPath,
        core: data,
        events,
        highlight,
        player,
        preset: resolvedPreset,
        geometryDir,
        tickrate: data.tickrate || 64
      });
      if (Array.isArray(recordingMetadata.clips)) {
        anchors.forEach((clipAnchors, index) => {
          if (clipAnchors && recordingMetadata.clips[index]) recordingMetadata.clips[index].cameraAnchors = clipAnchors;
        });
      }
    } catch {}
  }
  const job = {
    demoPath: item.demoPath,
    demoId: demoId ?? item.demoId ?? null,
    demoDate: demoDate ?? item.demoDate ?? null,
    map: data.map,
    player,
    highlight,
    ...(preset !== undefined && preset !== null ? { preset } : {}),
    ...(item.video && typeof item.video === 'object' && !Array.isArray(item.video) ? { video: { ...item.video } } : {}),
    ...(recordingMetadata ? { recordingMetadata } : {})
  };
  return { job, player, highlight, recordingMetadata };
}

module.exports = { buildRecordingJob };
