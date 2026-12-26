'use strict';

// Downloads/community/auto-status IPC handlers (extracted from main.js). Thin registrar with
// injected services and mutable-state accessors; channel names/payloads unchanged.

function registerDownloadsIpc(ctx) {
  const {
    handle,
    log,
    getDownloader,
    checkMatches,
    getCommunityState,
    setCommunityState,
    signIn,
    signOut,
    autoStatus
  } = ctx;

  handle('downloads:list', () => ({ ...getDownloader().list(), community: getCommunityState() }));
  handle('downloads:check', () => checkMatches(true));
  handle('downloads:get', id => {
    getDownloader().enqueue(id);
    return getDownloader().list();
  });
  handle('community:signIn', async () => {
    const ok = await signIn(log);
    if (ok) setCommunityState('ok');
    return ok;
  });
  handle('community:signInStore', () => signIn(log, { store: true }));
  handle('community:signOut', async () => {
    await signOut();
    setCommunityState('signedOut');
    log('signed out of Steam Community (button)');
    return true;
  });
  handle('auto:status', () => autoStatus());
}

module.exports = { registerDownloadsIpc };
