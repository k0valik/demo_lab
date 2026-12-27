'use strict';

// Watch-in-CS2 and practice-goto IPC handlers (extracted from main.js). Preserves CS2 ownership claim/
// release ordering, HLAE session reuse and syncFinishKey updates.

function registerSessionIpc(ctx) {
  const {
    handle,
    path,
    requireCapability,
    cs2Ownership,
    sessions,
    hlae,
    hlaeDir,
    demoRef,
    parseDemo,
    resolvePlayerIdentity,
    normalizeSlot,
    safeConsoleName,
    prepareWatchCommands,
    preparePracticeLoadCommands,
    preparePracticeServerCommands,
    preparePracticeGotoCommands,
    loadMap,
    syncFinishKey,
    getRecorder,
    getWatching,
    setWatching,
    getTraining,
    getEnv
  } = ctx;

  // "View demo" / "Watch in CS2": opens the demo in CS2 through HLAE, as for recording, and jumps to
  // a moment in one player's eyes.
  //   tick    where to go (default: the start of the first round); playback starts `lead` seconds before it
  //   name    player to spectate (optional, resolved through the demo player manifest)
  //   steamid SteamID64 of the player to spectate (preferred over name)
  //   pause   pause on `tick` (e.g. the moment a grenade leaves the hand)
  // CS2 stays open afterwards; the next request reuses it.
  handle('demo:watch', async (file, { tick = null, name = '', steamid = '', lead = 0, pause = false } = {}) => {
    requireCapability('recording', 'Opening CS2 through HLAE is only supported on Windows.');
    if (getRecorder()) throw new Error('A recording is running. Wait until it has finished.');
    if (getWatching()) throw new Error('CS2 is still opening the demo. Wait a moment.');
    if (getTraining() || cs2Ownership.is('training') || cs2Ownership.is('scenarioRecord') || cs2Ownership.is('practice'))
      throw new Error('CS2 is still busy with the previous request. Wait a moment.');
    if (!cs2Ownership.canClaim('watch')) throw new Error('CS2 is still busy with the previous request. Wait a moment.');
    if (!getEnv().csgoDir) throw new Error('CS2 installation not found. Set it in Settings.');
    const missing = hlae.missingFiles(hlaeDir());
    if (missing.length)
      throw new Error(
        `HLAE_MISSING: Viewing demos in CS2 needs HLAE, which is not installed or incomplete in ${hlaeDir()} (missing: ${missing.join(', ')}). Install it from Settings → Dependencies → Install / update recording components.`
      );
    cs2Ownership.claim('watch');
    try {
      const open = (async () => {
        const session = await sessions.session();
        if (sessions.viewer.demo !== file) {
          session.mark();
          await session.send([`playdemo "${demoRef(getEnv().csgoDir, file, path.join(getEnv().csgoDir, 'demolab_watch'))}"`]);
          if (!(await session.waitFor(/Demo is version|Signon traffic "DEMO"/, 180000, () => false)))
            throw new Error('CS2 did not load the demo within 3 minutes.');
          await new Promise(r => setTimeout(r, 3000));
          sessions.viewer.demo = file;
          sessions.viewer.map = null;
          syncFinishKey();
        }
        const data = await parseDemo(file);
        if (tick == null) tick = data.rounds[0]?.startTick ?? 1;
        const round = [...(data.rounds || [])].reverse().find(r => r.startTick <= tick)?.num ?? null;
        const identity = resolvePlayerIdentity(data, { steamid, name }, round);
        const slot = normalizeSlot(identity?.slot);
        const who = safeConsoleName(identity?.name || name);
        await session.send(prepareWatchCommands({ tick, lead, slot, who, pause }));
      })();
      setWatching(open);
      await open;
    } finally {
      setWatching(null);
      cs2Ownership.release('watch');
    }
    return true;
  });

  // "Practice in CS2": opens the lineup's map on a private practice server in the HLAE CS2 and puts the
  // player on the throw spot, aiming the same way, with the grenade in hand. Later lineups on the same
  // map only teleport.
  handle('practice:goto', async ({ map, from, angle, type, side }) => {
    requireCapability('recording', 'Opening CS2 through HLAE is only supported on Windows.');
    if (getRecorder()) throw new Error('A recording is running. Wait until it has finished.');
    if (getWatching() || getTraining()) throw new Error('CS2 is still busy with the previous request. Wait a moment.');
    if (!cs2Ownership.canClaim('practice')) throw new Error('CS2 is still busy with the previous request. Wait a moment.');
    if (!getEnv().csgoDir) throw new Error('CS2 installation not found. Set it in Settings.');
    if (!/^[a-z0-9_]+$/i.test(map || '') || !Array.isArray(from) || from.length < 3 || from.some(v => !Number.isFinite(v)))
      throw new Error('This lineup has no exact throw spot (paste the getpos_exact line in Edit).');
    const missing = hlae.missingFiles(hlaeDir());
    if (missing.length)
      throw new Error(
        `HLAE_MISSING: Practicing in CS2 needs HLAE, which is not installed or incomplete in ${hlaeDir()} (missing: ${missing.join(', ')}). Install it from Settings → Dependencies (Install / update recording components).`
      );
    cs2Ownership.claim('practice');
    try {
      const open = (async () => {
        const session = await sessions.session();
        await session.send(['mirv_script_spec_lock 0']).catch(() => {});
        if (sessions.viewer.map !== map) {
          // Casual again: the procedural training map leaves CS2 in Custom
          await session.send(preparePracticeLoadCommands());
          await loadMap(session, map);
          await session.send(preparePracticeServerCommands(side));
          await new Promise(r => setTimeout(r, 2500));
          sessions.viewer.map = map;
          sessions.viewer.demo = null;
          syncFinishKey();
        }
        await session.send(preparePracticeGotoCommands({ from, angle, type, side }));
      })();
      setWatching(open);
      await open;
    } finally {
      setWatching(null);
      cs2Ownership.release('practice');
    }
    return true;
  });


}

module.exports = { registerSessionIpc };
