// Thin IPC registration for OBS display-capture control on the live Economy sidecar. Renderer
// input is whitelisted/validated main-side; paths/processes never cross the IPC boundary directly.
const {
  normalizeCaptureConfigureInput,
  normalizeCaptureFramesInput,
  normalizeCaptureFrameGetInput
} = require('./gegenschlagCapture');

function registerEconomyCaptureIpc({ handle, service } = {}) {
  if (typeof handle !== 'function') throw new Error('registerEconomyCaptureIpc needs an IPC handle function.');
  if (!service) throw new Error('registerEconomyCaptureIpc needs the Gegenschlag service.');

  handle('economyLive:captureStatus', () => service.captureStatus());
  handle('economyLive:capturePreflight', () => service.capturePreflight());
  handle('economyLive:captureConfigure', raw => service.captureConfigure(normalizeCaptureConfigureInput(raw)));
  handle('economyLive:captureStart', () => service.captureStart());
  handle('economyLive:captureStop', () => service.captureStop());
  handle('economyLive:captureScreenshot', () => service.captureScreenshot());
  handle('economyLive:captureFrames', raw => service.captureFrames(normalizeCaptureFramesInput(raw)));
  handle('economyLive:captureFrameGet', raw => service.captureFrameGet(normalizeCaptureFrameGetInput(raw)));
}

module.exports = { registerEconomyCaptureIpc };
