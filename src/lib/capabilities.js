// Platform capabilities. Main-process handlers still guard Windows-only services so a stale or
// hand-crafted renderer request can't spawn a Windows tool on Linux.
function capabilities({ platform = process.platform, parserSource = 'npm', ffmpeg = false } = {}) {
  const windows = platform === 'win32';
  const desktop = windows || platform === 'linux';
  return {
    platform,
    windows,
    parser: parserSource,
    ffmpeg: !!ffmpeg,
    recording: windows,
    hlae: windows,
    steamGc: windows,
    steamStorage: windows,
    replay3d: desktop,
    updater: windows,
    steamCommunity: true
  };
}

module.exports = { capabilities };
