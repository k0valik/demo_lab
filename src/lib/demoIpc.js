'use strict';

// Demo discovery/analysis/art/lobby query IPC handlers (extracted from main.js): demos list,
// parser health, highlight queue/stack, profile, players, deaths/weapons/map queries, demo analyze/
// stats/heat/replay/integrity/aim/deaths/rounds/rename, art/radar, auto status, lobby/bench, Replay3D,
// HLTV, aim batch and community-baseline comparison. Thin registrar: main passes handle + services.

function registerDemoIpc(ctx) {
  const {
    handle,
    fs,
    path,
    s,
    log,
    send,
    mySteamId,
    requireCapability,
    env,
    store,
    matchStacks,
    hltv,
    replay3d,
    themeArt,
    ClipTiming,
    gameMode,
    AIM_VERSION,
    INTEGRITY_VERSION,
    effectiveStack,
    rankForStack,
    toHighlightView,
    matchScore,
    playerStats,
    participantsOf,
    buildMatchStats,
    buildWeapons,
    buildRounds,
    summarizeAim,
    scoreIntegrity,
    baselineSummary,
    comparePlayerToBaseline,
    playerAimSamples,
    radarMapsPath,
    benchmarksPath,
    scanDemos,
    parseDemo,
    replayPayload,
    demoData,
    demoIntegrity,
    demoRounds,
    heatOf,
    summaryOf,
    positionsOf,
    readCache,
    aimSummaryOf,
    deathsOf,
    lobbyOf,
    metaOf,
    deathCounts,
    weaponTotalsOf,
    roundsFailed,
    needsMoves,
    needsMeta,
    fillRounds,
    aimBatchStatus,
    getAimBatch,
    runAimBatch,
    aimFactsOf,
    coreNameOf,
    baselineSync,
    candidatePoolCached,
    candidatePoolOf,
    analysisFromPool,
    analysis,
    parserHealthState,
    emitParserHealth
  } = ctx;

  handle('demos:list', () => {
    const me = mySteamId();
    const list = scanDemos().map(d => {
      const data = store.readCore(d.id);
      let summary = null;
      if (data) {
        // Only use an already-built pool: building every demo's candidate pool synchronously here
        // blocks the first paint/startup. The renderer's background analyze pass fills summaries
        // one demo at a time right after the list appears.
        const pool = candidatePoolCached(d.id, data);
        if (pool) {
          const a = analysisFromPool(d.path, data, pool, me);
          summary = {
            map: data.map,
            highlights: a.playerFound ? a.highlights.length : null,
            best: a.highlights?.reduce((m, h) => Math.max(m, h.score), 0) ?? 0,
            score: a.score || null,
            stats: a.stats || null
          };
        }
      }
      const failure = store.failure(d.id);
      return { ...d, summary, failure: failure && { map: failure.map } };
    });
    emitParserHealth();
    return list;
  });
  handle('parserHealth:get', () => parserHealthState());

  // Team-wide candidate queue across parsed demos. Each match uses its saved stack, falling back to
  // the requested/default single player when no explicit stack has been chosen. Copied demos count
  // once. Match metadata is returned even when the current stack has zero candidates so the picker
  // remains reachable.
  handle('highlights:queue', async steamid => {
    const items = [];
    const matches = [];
    const seen = new Set();
    const defaultPlayer = steamid || mySteamId();
    let parsed = 0;
    for (const d of scanDemos()) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      const data = store.readCore(d.id);
      if (!data) continue;
      parsed++;
      const pool = await candidatePoolOf(d.path, data);
      const participants = participantsOf(data);
      const savedStack = matchStacks ? matchStacks.get(d.id, participants) : [];
      const stack = effectiveStack(savedStack, participants, defaultPlayer);
      const ranked = rankForStack(pool, stack.players);
      const demo = {
        id: d.id,
        path: d.path,
        name: d.name,
        customName: d.customName,
        date: d.date,
        mode: gameMode(data),
        rounds: Array.isArray(data.rounds) ? data.rounds.length : null
      };
      for (const candidate of ranked) {
        items.push({
          demo,
          map: data.map,
          score: matchScore(data, candidate.player.steamid),
          player: { steamid: candidate.player.steamid, name: candidate.player.name, person: candidate.player.person },
          highlight: toHighlightView(candidate, { tickrate: data.tickrate || 64, clipTiming: ClipTiming.normalize(s().clipTiming) })
        });
      }
      const scorePlayer = stack.players[0] || defaultPlayer;
      matches.push({
        id: d.id,
        demo,
        map: data.map,
        score: matchScore(data, scorePlayer),
        count: ranked.length,
        participants,
        savedStack,
        effectiveStack: stack.players,
        stackSource: stack.source
      });
    }
    return { items, matches, parsed, total: seen.size };
  });

  // Save (or clear) the friend's explicit stack selection for one match. Validated against the
  // parsed demo's participants; clearing falls back to the single-player default on the next query.
  handle('stacks:set', (demoId, players) => {
    const d = scanDemos().find(x => x.id === demoId);
    if (!d) throw new Error('This match is no longer in your demo folders.');
    const data = store.readCore(d.id);
    if (!data) throw new Error('This match is not parsed yet.');
    const participants = participantsOf(data);
    const saved = matchStacks.set(d.id, players, participants);
    return { demoId: d.id, savedStack: saved };
  });

  // The overview dashboard: a player's summary (me unless another SteamID is given) for every parsed demo
  // they played in (each demo once, even if copied). Demos that aren't parsed yet are skipped; the renderer
  // asks again as the background parsing goes on. Positions are only needed for my Maps page.
  handle('profile:get', steamid => {
    const self = mySteamId();
    const me = steamid || self;
    const mine = me === self;
    const matches = [];
    const seen = new Set();
    const noRounds = [];
    let aimMissing = 0;
    for (const d of scanDemos()) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      const sum = me ? summaryOf(d.id, me) : null;
      if (!sum) continue;
      const positions = mine ? positionsOf(d.id, me) : null;
      if (positions === undefined && !roundsFailed.has(d.id)) noRounds.push(d.path);
      const aim = aimSummaryOf(d.id, me);
      if (aim === undefined) aimMissing++;
      const deaths = deathsOf(d.id, me);
      if (deaths === undefined && !roundsFailed.has(d.id) && !noRounds.includes(d.path)) noRounds.push(d.path);
      if ((needsMoves(d.id) || needsMeta(d.id)) && !noRounds.includes(d.path)) noRounds.push(d.path);
      matches.push({
        id: d.id,
        path: d.path,
        date: d.date,
        customName: d.customName,
        ...sum,
        positions: positions || null,
        aim: aim || null,
        review: deathCounts(deaths),
        meta: metaOf(d.id, me)
      });
    }
    fillRounds(noRounds);
    return {
      steamid: me,
      mine,
      name: matches[0]?.name || (mine && env.steamUser?.name) || '',
      matches,
      aimMissing,
      aimBatch: aimBatchStatus(),
      positionsPending: noRounds.length
    };
  });
  // Everyone in my parsed demos, for the player search: names they used, how many matches, and how many
  // of those were with me or against me.
  handle('players:list', () => {
    const self = mySteamId();
    const by = new Map();
    const seen = new Set();
    let demos = 0;
    for (const d of scanDemos()) {
      // newest first, so the first name seen is the latest one
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      const core = store.readCore(d.id);
      if (!core) continue;
      demos++;
      const myTeam = {}; // round -> my team letter
      for (const r of core.rounds) if (r.roster[self]) myTeam[r.num] = r.roster[self].team;
      for (const p of core.players) {
        const x =
          by.get(p.steamid) ||
          by
            .set(p.steamid, { steamid: p.steamid, name: p.name, names: [], matches: 0, with: 0, against: 0, last: d.date, maps: {} })
            .get(p.steamid);
        if (p.name && !x.names.includes(p.name)) x.names.push(p.name);
        x.matches++;
        x.maps[core.map] = (x.maps[core.map] || 0) + 1;
        const r = core.rounds.find(r => r.roster[p.steamid] && myTeam[r.num]);
        if (r && p.steamid !== self) x[r.roster[p.steamid].team === myTeam[r.num] ? 'with' : 'against']++;
      }
    }
    return { self, players: [...by.values()], demos };
  });
  // Compare page: everyone's numbers in every parsed demo (lobbyOf), for "better than N % of your lobbies".
  handle('lobby:get', () => {
    const matches = [];
    const seen = new Set();
    let pending = 0;
    for (const d of scanDemos()) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      const v = lobbyOf(d.id);
      if (v === undefined) {
        if (!store.failure(d.id)) pending++;
        continue;
      }
      if (v) matches.push({ id: d.id, date: d.date, ...v });
    }
    return { matches, pending };
  });
  // Compare page benchmarks: the reference estimates per rank (src/data/benchmarks.json) and the HLTV
  // stats saved by the last "Update from HLTV".
  handle('bench:get', () => ({
    ref: JSON.parse(fs.readFileSync(benchmarksPath, 'utf8')),
    hltv: hltv.get(),
    hltvRunning: !!hltv.running
  }));
  handle('replay3d:status', map => replay3d.status(map));
  handle('replay3d:open', opts => {
    requireCapability('replay3d', 'The 3D replay is only supported on Windows and Linux.');
    return replay3d.open(opts);
  });
  handle('replay3d:build', () => {
    requireCapability('replay3d', 'The 3D replay is only supported on Windows and Linux.');
    return replay3d.build(line => send('replay3d:progress', line));
  });
  handle('hltv:refresh', () => hltv.refresh({ log: (...a) => log(...a), onProgress: p => send('hltv:progress', p) }));

  handle('aim:batch', (action, steamid) => {
    if (action === 'start' && !getAimBatch()) runAimBatch(steamid).catch(e => log('aim batch failed', e.message));
    if (action === 'cancel' && getAimBatch()) getAimBatch().cancelled = true;
    if (action === 'resume' && getAimBatch()) getAimBatch().cancelled = false;
    return aimBatchStatus();
  });

  // Local-corpus baseline and player comparison cards (Matches stats view + Compare page). Reads
  // cached aim facts only; never parses demos or triggers the expensive tick pass.
  handle('baseline:get', () => {
    const baseline = baselineSync();
    return { summary: baselineSummary(baseline) };
  });
  handle('baseline:compare', (steamid, opts = {}) => {
    const baseline = baselineSync();
    const wanted = String(steamid || '');
    const demoFilter = opts && typeof opts.demoId === 'string' ? opts.demoId : null;
    const demoIds = opts && Array.isArray(opts.demoIds) ? new Set(opts.demoIds.map(String)) : null;
    const samples = [];
    const seen = new Set();
    let playerDemos = 0;
    let aimMissing = 0;
    for (const d of scanDemos()) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      if (demoFilter && d.id !== demoFilter) continue;
      if (demoIds && !demoIds.has(d.id)) continue;
      const core = store.readCore(d.id);
      if (!core) continue;
      const inDemo =
        core.players?.some(p => p.steamid === wanted) ||
        core.rounds?.some(r => r.roster && Object.prototype.hasOwnProperty.call(r.roster, wanted));
      if (!inDemo) continue;
      playerDemos++;
      const aim = aimFactsOf(d.id);
      if (!aim) {
        aimMissing++;
        continue;
      }
      const sample = playerAimSamples(aim, core, wanted);
      sample.demoId = d.id;
      sample.date = d.date;
      sample.customName = d.customName;
      sample.map = core.map;
      samples.push(sample);
    }
    const name =
      samples[0]?.name ||
      coreNameOf(wanted) ||
      wanted;
    const comparison = comparePlayerToBaseline({ baseline, samples, steamid: wanted, name });
    return {
      steamid: wanted,
      name,
      playerDemos,
      aimMissing,
      baseline: baselineSummary(baseline),
      comparison
    };
  });
  handle('baseline:match', async file => {
    const { core } = await demoData(file);
    const id = store.idOf(file);
    const baseline = baselineSync();
    const aim = aimFactsOf(id);
    if (!aim) {
      return {
        available: false,
        reason: 'no_aim',
        visibility: null,
        baseline: baselineSummary(baseline),
        players: []
      };
    }
    if (aim.los !== true) {
      return {
        available: false,
        reason: 'radar_fallback',
        visibility: 'radar',
        baseline: baselineSummary(baseline),
        players: []
      };
    }
    const players = (core.players || []).map(p => {
      const sample = playerAimSamples(aim, core, p.steamid);
      sample.demoId = id;
      sample.map = core.map;
      return {
        steamid: p.steamid,
        name: p.name,
        comparison: comparePlayerToBaseline({ baseline, samples: [sample], steamid: p.steamid, name: p.name })
      };
    });
    return {
      available: true,
      reason: null,
      visibility: 'geometry',
      baseline: baselineSummary(baseline),
      players
    };
  });

  // Death review of every parsed demo a player played (me unless a SteamID is given), newest first, for the
  // overview's drill-down. Demos without the round facts yet are counted in pending.
  handle('deaths:all', steamid => {
    const me = steamid || mySteamId();
    const matches = [];
    const seen = new Set();
    let pending = 0;
    for (const d of scanDemos()) {
      if (seen.has(d.id) || !me) continue;
      seen.add(d.id);
      const sum = summaryOf(d.id, me);
      if (!sum) continue;
      const v = deathsOf(d.id, me);
      if (v === undefined) {
        pending++;
        continue;
      }
      if (v)
        matches.push({
          id: d.id,
          path: d.path,
          date: d.date,
          customName: d.customName,
          map: sum.map,
          mode: sum.mode,
          result: sum.result,
          score: sum.score,
          ...v
        });
    }
    return { steamid: me, matches, pending };
  });

  // Aim page: a player's weapon numbers in every parsed demo they played (me unless a SteamID is given).
  handle('weapons:all', steamid => {
    const me = steamid || mySteamId();
    const matches = [];
    const seen = new Set();
    let pending = 0;
    for (const d of scanDemos()) {
      if (seen.has(d.id) || !me) continue;
      seen.add(d.id);
      const v = weaponTotalsOf(d.id, me);
      if (v === undefined) {
        if (!store.failure(d.id)) pending++;
        continue;
      }
      if (v) matches.push({ id: d.id, date: d.date, customName: d.customName, mode: summaryOf(d.id, me)?.mode || null, ...v });
    }
    return { steamid: me, matches, pending };
  });

  // Heatmap points of every parsed demo on one map, for me (who = steamid) or for everyone (who = 'all').
  handle('map:heat', (map, who) => {
    const steamid = who === 'all' ? null : who || mySteamId();
    const points = [];
    const seen = new Set();
    let matches = 0;
    for (const d of scanDemos()) {
      if (seen.has(d.id) || store.readCore(d.id)?.map !== map) continue;
      seen.add(d.id);
      const pts = heatOf(d.id, steamid);
      if (!pts?.length) continue;
      matches++;
      for (const p of pts) points.push(p);
    }
    return { map, matches, points };
  });

  handle('demo:analyze', async (file, steamid) => analysis(file, await parseDemo(file), steamid || mySteamId()));
  handle('demo:stats', async file => {
    const { core, events } = await demoData(file);
    return buildMatchStats(core, events, mySteamId(), { sides: true });
  });
  // Weapons tab: every hit, kill and shot as rows the renderer filters and adds up.
  handle('demo:weapons', async file => {
    const { core, events } = await demoData(file);
    return buildWeapons(core, events);
  });
  // Heatmap points for a player in this demo, or in every already-analyzed demo of the same map
  // (scope 'map'; demos not parsed yet are skipped rather than parsed now).
  handle('demo:heat', async (file, steamid, scope) => {
    const core = await parseDemo(file);
    const ids = new Set([store.idOf(file)]);
    if (scope === 'map') for (const d of scanDemos()) if (store.readCore(d.id)?.map === core.map) ids.add(d.id);
    const points = [];
    let matches = 0;
    for (const id of ids) {
      const pts = heatOf(id, steamid);
      if (!pts) continue;
      if (pts.length) matches++;
      for (const p of pts) points.push(p);
    }
    return { map: core.map, matches, points };
  });
  // Everything the 2D replay needs: sampled positions, grenade paths, shots and bomb events from the
  // track file, plus kills, damage, flashes and grenade effects from the stored events.
  handle('demo:replay', async file => replayPayload(file));
  // Integrity tab: per player, how unusual their aim and game sense look, and the moments behind it.
  handle('demo:integrity', async file => {
    const { core, facts, aim } = await demoIntegrity(file);
    return scoreIntegrity(facts, core, mySteamId(), aim);
  });
  // The same, only when this match was already checked (the scoreboard's warnings): never starts the check.
  handle('demo:integrityCached', async file => {
    const core = readCache(file);
    if (!core) return null;
    const id = store.idOf(file);
    const facts = store.readExtra(store.integrityFile(id), INTEGRITY_VERSION);
    if (!facts) return null;
    return scoreIntegrity(facts, core, mySteamId(), store.readExtra(store.aimFile(id), AIM_VERSION));
  });
  // Aim tab: counter-strafing, accuracy, crosshair placement and time to damage (same pass as Integrity).
  handle('demo:aim', async file => {
    const { core, aim } = await demoIntegrity(file);
    return summarizeAim(aim, core, mySteamId());
  });
  // Deaths tab: one player's deaths in this match with what went wrong (point-of-view player by default: me).
  handle('demo:deaths', async (file, steamid) => {
    await demoRounds(file);
    const id = store.idOf(file);
    const v = deathsOf(id, steamid || mySteamId());
    if (v === undefined) throw new Error('The positions at each kill could not be read from this demo.');
    return v;
  });
  // Round strip and Economy tab. Without the money facts (unreadable) the rounds still come back, without buys.
  handle('demo:rounds', async (file, steamid) => {
    const { core, events } = await demoData(file);
    let facts = null;
    try {
      facts = await demoRounds(file);
    } catch (e) {
      log('rounds:', e.message);
    }
    return buildRounds(core, events, facts, steamid || mySteamId());
  });
  handle('art:list', () => themeArt.list());
  handle('art:shot', (name, thumb) => themeArt.shot(name, thumb));
  handle('art:team', code => themeArt.team(code));
  handle('art:teamSvg', code => themeArt.teamSvg(code));
  handle('art:weapon', code => themeArt.weapon(code));
  handle('art:mapIcon', map => themeArt.mapIcon(map));
  handle('art:killIcon', name => themeArt.killIcon(name));
  handle('radar:maps', () => JSON.parse(fs.readFileSync(radarMapsPath, 'utf8')));
  handle('demo:rename', (file, name) => {
    const id = store.idOf(file);
    store.setName(id, name);
    emitParserHealth();
    return store.name(id);
  });

  // Explicit recording-asset management: DemoLab resolves the vetted manifest targets and the
  // FragLight sidecar performs local checks / verified updates into the managed app-data folders.

}

module.exports = { registerDemoIpc };
