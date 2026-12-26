'use strict';

// Shell-adjacent app IPC handlers (extracted from main.js): env/i18n/settings, inventory/storage,
// investments, avatars, recording asset bridge, updater, downloads/community sign-in. Thin registrar
// with injected services and mutable-state accessors; capability gates and error texts unchanged.
const { resolveAllRuntimePaths, overrideWarnings } = require('./runtimePaths');

function registerAppIpc(ctx) {
  const {
    handle,
    fs,
    path,
    app,
    shell,
    s,
    settings,
    env,
    log,
    send,
    localeCatalog,
    systemLocale,
    syncMainLanguage,
    resolveRecordingHelperInfo,
    ffmpeg,
    hlae,
    hlaeDir,
    hlaeOverrideWarning,
    pinsSummary,
    loadManifest,
    repoRoot,
    outputDir,
    mySteamId,
    isCs2Running,
    currentCapabilities,
    requireCapability,
    parserThreads,
    refreshEnv,
    watchDemoFolders,
    inventory,
    steamClient,
    investments,
    community,
    localCurrency,
    signIn,
    signOut,
    downloader,
    checkMatches,
    updater,
    assetsBridge,
    normalizeAssetInput,
    captureSite,
    avatars,
    autoStatus,
    getEncoderReady,
    setEncoderReady,
    getFfmpegFound,
    getCommunityState,
    setCommunityState,
    getMarketImportRunning,
    setMarketImportRunning,
    getRecorder,
    getAutoRunning,
    setUpdating,
    getDependenciesSummary = () => null
  } = ctx;

  handle('env:get', async () => {
    await getEncoderReady();
    const recordingHelper = resolveRecordingHelperInfo({
      settings: s(),
      resourcesPath: process.resourcesPath,
      repoRoot: repoRoot,
      env,
      platform: process.platform
    });
    const encoderOverride = ffmpeg.overrideWarning({
      settings: s(),
      env: process.env,
      userData: app.getPath('userData'),
      platform: process.platform
    });
    const hlaeOverride = hlaeOverrideWarning({ settings: s(), env: process.env, userData: app.getPath('userData') });
    const pathOptions = {
      repoRoot,
      resourcesPath: process.resourcesPath,
      userData: app.getPath('userData'),
      platform: process.platform,
      arch: process.arch,
      env: process.env,
      settings: s()
    };
    const allPaths = resolveAllRuntimePaths(pathOptions);
    const effectivePaths = Object.fromEntries(
      Object.entries(allPaths).map(([kind, info]) => [
        kind,
        { path: info.path || '', tier: info.tier || 'missing', source: info.source || '', warnings: info.warnings || [] }
      ])
    );
    const overrideList = [...new Set([hlaeOverride, encoderOverride, ...overrideWarnings(pathOptions)].filter(Boolean))];
    return {
      ...env,
      ffmpeg: getFfmpegFound(),
      encoder: ffmpeg.encoder,
      outputDir: outputDir(),
      mySteamId: mySteamId(),
      cs2Running: isCs2Running(),
      hlae: { dir: hlaeDir(), installed: hlae.isInstalled(hlaeDir()), version: hlae.hlaeVersion(hlaeDir()) },
      assetPins: pinsSummary(loadManifest()),
      assetOverrideWarning: overrideList.join(' '),
      effectivePaths,
      assets: assetsBridge?.getCachedStatus() || null,
      dependencies: getDependenciesSummary(),
      recordingHelper: recordingHelper.helper
        ? {
            available: true,
            source: recordingHelper.helper.source,
            nodePath: recordingHelper.helper.nodePath,
            parserDir: recordingHelper.helper.parserDir
          }
        : { available: false, error: recordingHelper.error },
      capabilities: currentCapabilities()
    };
  });

  handle('i18n:get', () => ({
    catalog: localeCatalog,
    systemLocale: systemLocale(),
    forcedLanguage: ['en', 'hu'].includes(process.env.DEMOLAB_LANG) ? process.env.DEMOLAB_LANG : ''
  }));
  handle('settings:get', () => s());
  handle('settings:set', patch => {
    const old = s();
    const next = settings.update(patch);
    if (patch.language !== undefined) syncMainLanguage();
    // Legacy path overrides are ignored for managed resolution; refresh env/status warnings only.
    if (patch.ffmpegPath !== undefined || patch.hlae?.path !== undefined) {
      assetsBridge?.refreshStatusCache().catch(e => log('assets refresh:', e.message));
      refreshEnv();
    }
    if (patch.cs2Dir !== undefined) refreshEnv();
    if (patch.encoder !== undefined && patch.encoder !== old.encoder) setEncoderReady(ffmpeg.pickEncoder(next.encoder));
    if (patch.lowEnd !== undefined) parserThreads(next.lowEnd);
    if (patch.demoFolders !== undefined || patch.cs2Dir !== undefined) watchDemoFolders();
    return next;
  });

  // A player's inventory (me unless another SteamID is given) with prices from the chosen source.
  handle('inventory:get', (steamid, refresh) =>
    inventory.get(steamid || mySteamId(), {
      source: s().inventory.source,
      stickerShare: s().inventory.stickerShare,
      refresh: !!refresh,
      storageAccount: steamClient.status()
    })
  );
  handle('storage:status', () => ({ ...steamClient.status(), cs2Running: isCs2Running() }));
  handle('storage:login', credentials => {
    requireCapability('steamStorage', 'Reading Steam storage units is only supported on Windows.');
    return steamClient.login(credentials);
  });
  handle('storage:guard', code => steamClient.guardCode(code));
  handle('storage:cancel', () => steamClient.cancel());
  handle('storage:logout', () => steamClient.logout());
  handle('storage:read', async () => {
    requireCapability('steamStorage', 'Reading Steam storage units is only supported on Windows.');
    const { steamid, t, units } = await steamClient.readStorage();
    return { steamid, t, units: units.map(({ id, name, count }) => ({ id, name, count })) };
  });
  handle('inventory:market', name => inventory.market(name));
  handle('inventory:defaults', () => ({ currency: localCurrency(app.getLocaleCountryCode()) }));
  handle('investments:get', () => investments.get({ source: s().inventory.source }));
  handle('investments:add', entry => investments.add(entry, { source: s().inventory.source }));
  handle('investments:update', (id, patch) => investments.update(id, patch, { source: s().inventory.source }));
  handle('investments:remove', id => investments.remove(id));
  handle('investments:search', q => investments.search(q, { source: s().inventory.source }));
  handle('investments:importMarket', async ({ full = false } = {}) => {
    if (getMarketImportRunning()) throw new Error('A market import is already running.');
    setMarketImportRunning(true);
    try {
      const r = await community.marketHistory({
        stopBefore: full ? 0 : investments.marketSyncedAt,
        onProgress: p => send('investments:importProgress', p)
      });
      const counts = await investments.importMarket(r.entries, { source: s().inventory.source }, { complete: r.complete });
      setCommunityState('ok');
      log(
        `market import: read=${r.entries.length}, added=${counts.added}, sold=${counts.sold}, unmatched=${counts.unmatched}, skipped=${counts.skipped}`
      );
      return { ...counts, read: r.entries.length, complete: r.complete, note: r.note };
    } catch (err) {
      if (err.signedOut) setCommunityState('signedOut');
      throw err;
    } finally {
      setMarketImportRunning(false);
    }
  });
  // CS2 in-game store (Major capsules, passes…): read the Steam purchase history, hand the receipts back
  // for review, and save only what the review sends.
  handle('investments:storePreview', async () => {
    if (getMarketImportRunning()) throw new Error('An import is already running.');
    setMarketImportRunning(true);
    try {
      const r = await community.storeHistory({ onProgress: p => send('investments:importProgress', { ...p, store: true }) });
      const preview = await investments.previewStore(r.receipts, { source: s().inventory.source });
      log(
        `store import: rows=${r.rows}, receipts=${r.receipts.length}, new=${preview.receipts.length}, refunded=${r.skipped.refunded}, unidentified=${r.skipped.unidentified}, complete=${r.complete}`
      );
      return { ...preview, read: r.receipts.length, rows: r.rows, skipped: r.skipped, complete: r.complete, note: r.note };
    } finally {
      setMarketImportRunning(false);
    }
  });
  handle('investments:storeImport', async selection => {
    const counts = await investments.importStore(selection);
    log(`store import: added=${counts.added}, receipts=${counts.receipts}, skipped=${counts.skipped}`);
    return counts;
  });
  handle('investments:storeReceipt', url => {
    if (typeof url === 'string' && url.startsWith('https://help.steampowered.com/')) shell.openExternal(url);
    return true;
  });

  handle('investments:captureSite', async key => {
    const result = await captureSite(key, { dir: path.join(app.getPath('userData'), 'site-captures'), log });
    if (result.file) shell.showItemInFolder(result.file);
    return result;
  });
  handle('avatars:get', ids => avatars.get(Array.isArray(ids) ? ids : []));
  handle('auto:status', () => autoStatus());
  handle('assets:status', () => assetsBridge.status());
  handle('assets:check', params => assetsBridge.check(normalizeAssetInput(params)));
  handle('assets:update', params => assetsBridge.update(normalizeAssetInput(params, { allowForce: true })));
  // Legacy HLAE channels stay; the bridge delegates to the pinned sidecar asset path only (no
  // bundled archive fallback).
  handle('hlae:check', () => {
    requireCapability('hlae', 'HLAE is only supported on Windows.');
    return assetsBridge.hlaeCheck();
  });
  handle('hlae:update', () => {
    requireCapability('hlae', 'HLAE is only supported on Windows.');
    return assetsBridge.hlaeUpdate();
  });

  handle('update:state', () => updater.state());
  handle('update:check', async () => {
    requireCapability('updater', 'DemoLab updates are only supported on Windows.');
    const r = await updater.check();
    if (r.status === 'error') throw new Error(r.error);
    if (r.status === 'available' && r.installed && s().updates.auto) updater.download().catch(() => {});
    return updater.state();
  });
  handle('update:download', () => {
    requireCapability('updater', 'DemoLab updates are only supported on Windows.');
    return updater.download();
  });
  handle('update:page', () => {
    const p = updater.state().page;
    if (p?.startsWith('https://github.com/')) shell.openExternal(p);
    return true;
  });
  handle('update:install', () => {
    requireCapability('updater', 'DemoLab updates are only supported on Windows.');
    if (getRecorder()) throw new Error('Wait until the recording is finished.');
    if (getAutoRunning()) throw new Error('DemoLab is still reading a new match. Try again in a moment.');
    updater.install({ relaunch: true });
    setUpdating(true);
    setTimeout(() => app.quit(), 300);
    return true;
  });

  handle('downloads:list', () => ({ ...downloader.list(), community: getCommunityState() }));
  handle('downloads:check', () => checkMatches(true));
  handle('downloads:get', id => {
    downloader.enqueue(id);
    return downloader.list();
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


}

module.exports = { registerAppIpc };
