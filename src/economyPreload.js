const { contextBridge, ipcRenderer } = require('electron');

// Minimal sandbox-safe preload for the compact Economy companion window. It exposes only the live
// Economy IPC surface — no filesystem, shell, process, or general app APIs.
const call = async (channel, ...args) => {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) throw new Error(r.error);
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
  onUpdate: on('economyLive:update'),
  onPopoutState: on('economyLive:popoutState')
});
