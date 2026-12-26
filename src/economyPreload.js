const { contextBridge, ipcRenderer } = require('electron');

// Minimal sandbox-safe preload for the compact Economy companion window. It exposes only the live
// Economy IPC surface — no filesystem, shell, process, or general app APIs.
const call = async (channel, ...args) => {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) {
    const error = new Error(r.error);
    if (r.code) error.code = r.code;
    throw error;
  }
  return r.value;
};
const on = channel => cb => {
  const h = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
};

contextBridge.exposeInMainWorld('economyApi', {
  status: () => call('economyLive:status'),
  start: () => call('economyLive:start'),
  getState: options => call('economyLive:getState', options || {}),
  sessionList: () => call('economyLive:sessionList'),
  popout: input => call('economyLive:popout', input),
  popoutState: () => call('economyLive:popoutState'),
  getI18n: () => call('economyLive:i18n'),
  captureStatus: () => call('economyLive:captureStatus'),
  capturePreflight: () => call('economyLive:capturePreflight'),
  captureConfigure: input => call('economyLive:captureConfigure', input || {}),
  captureStart: () => call('economyLive:captureStart'),
  captureStop: () => call('economyLive:captureStop'),
  captureScreenshot: () => call('economyLive:captureScreenshot'),
  captureFrames: options => call('economyLive:captureFrames', options || {}),
  captureFrameGet: options => call('economyLive:captureFrameGet', options || {}),
  onUpdate: on('economyLive:update'),
  onPopoutState: on('economyLive:popoutState'),
  onCaptureStatus: on('economyLive:captureStatus'),
  onCaptureFrame: on('economyLive:captureFrame')
});
