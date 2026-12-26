// Thin IPC registration for the live Economy companion. Keeps input whitelisting main-side so the
// renderer can only request sidecar operations and pop-out actions, never paths/processes/files.
const {
  normalizeConfigureInput,
  normalizeManualSetInput,
  normalizeSessionOptions
} = require('./gegenschlagService');

const POPOUT_ACTIONS = new Set(['open', 'close', 'toggle', 'focus', 'state', 'setAlwaysOnTop']);

function invalidPopout(message) {
  const error = new Error(message);
  error.code = 'INVALID_REQUEST';
  return error;
}

function normalizePopoutInput(raw) {
  let action;
  let alwaysOnTop;
  if (typeof raw === 'string') {
    action = raw;
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    if (typeof raw.action !== 'string') throw invalidPopout('Invalid economy pop-out request.');
    action = raw.action;
    if (raw.alwaysOnTop !== undefined) {
      if (typeof raw.alwaysOnTop !== 'boolean') throw invalidPopout('alwaysOnTop must be true or false');
      alwaysOnTop = raw.alwaysOnTop;
    }
  } else {
    throw invalidPopout('Invalid economy pop-out request.');
  }
  if (!POPOUT_ACTIONS.has(action)) throw invalidPopout(`Unknown economy pop-out action: ${action}`);
  if (action === 'setAlwaysOnTop' && typeof alwaysOnTop !== 'boolean') {
    throw invalidPopout('alwaysOnTop must be true or false');
  }
  if (action === 'setAlwaysOnTop') return { action, alwaysOnTop };
  if (typeof raw === 'string') return action;
  return { action };
}

function registerEconomyLiveIpc({ handle, service, popout = null, updateSettings = null, getI18n = null, log = () => {} } = {}) {
  if (typeof handle !== 'function') throw new Error('registerEconomyLiveIpc needs an IPC handle function.');
  if (!service) throw new Error('registerEconomyLiveIpc needs the Gegenschlag service.');

  handle('economyLive:status', () => service.getStatus());
  handle('economyLive:start', async () => {
    await service.start();
    return service.getStatus();
  });
  handle('economyLive:configureGsi', async raw => {
    const clean = normalizeConfigureInput(raw);
    const result = await service.configureGsi(clean);
    if (typeof updateSettings === 'function' && (clean.port !== undefined || clean.observerMode !== undefined)) {
      const patch = {};
      if (clean.port !== undefined) patch.gsiPort = clean.port;
      if (clean.observerMode !== undefined) patch.observerMode = clean.observerMode;
      try {
        updateSettings(patch);
      } catch (error) {
        log(`economy: could not save GSI settings: ${error.message}`);
      }
    }
    return result;
  });
  handle('economyLive:uninstallGsi', () => service.uninstallGsi());
  handle('economyLive:getState', raw => service.getState(normalizeSessionOptions(raw)));
  handle('economyLive:manualGet', raw => service.manualGet(normalizeSessionOptions(raw)));
  handle('economyLive:manualSet', raw => service.manualSet(normalizeManualSetInput(raw)));
  handle('economyLive:manualClear', raw => service.manualClear(normalizeSessionOptions(raw)));
  handle('economyLive:sessionList', () => service.sessionList());
  handle('economyLive:sessionReplay', raw => service.sessionReplay(normalizeSessionOptions(raw)));
  handle('economyLive:popout', raw => {
    if (!popout) throw new Error('Economy pop-out is unavailable.');
    return popout.handle(normalizePopoutInput(raw));
  });
  handle('economyLive:popoutState', () =>
    popout
      ? popout.getState()
      : { open: false, alwaysOnTop: true, bounds: null, displayId: null }
  );
  if (typeof getI18n === 'function') handle('economyLive:i18n', () => getI18n());
}

module.exports = { registerEconomyLiveIpc, normalizePopoutInput };
