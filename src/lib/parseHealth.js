// Detects demos that parsed without throwing but look incomplete. A CS2 update can change event
// names, field names or payload shapes without making the parser crash; these checks turn that
// silent/partial breakage into a visible warning (see the parser health UI and diagnostics).
function checkParseHealth({ header, rawEvents, core, events, tickProbe } = {}) {
  const issues = [];
  const issueKey = issue => [issue.code, issue.event || '', (issue.fields || []).join(','), (issue.events || []).join(',')].join('|');
  const add = issue => {
    if (!issues.some(existing => issueKey(existing) === issueKey(issue))) issues.push(issue);
  };
  const h = header || {};
  const headerInfo = {
    map: h.map || null,
    patchVersion: h.patchVersion ?? null,
    gameDirectory: h.gameDirectory ?? null,
    demoVersion: h.demoVersion ?? null
  };
  if (!headerInfo.map) add({ code: 'missing_map' });

  const players = Array.isArray(core?.players) ? core.players : [];
  const rounds = Array.isArray(core?.rounds) ? core.rounds : [];
  const kills = Array.isArray(core?.kills) ? core.kills : [];
  const raw = Array.isArray(rawEvents) ? rawEvents : [];
  const extracted = events || {};

  if (!players.length) add({ code: 'no_players' });
  else {
    const fields = ['steamid', 'name'].filter(field => players.every(p => p?.[field] == null || p[field] === ''));
    if (fields.length) add({ code: 'missing_player_fields', fields });
  }

  if (!rounds.length) add({ code: 'no_rounds' });
  else {
    const fields = ['startTick', 'freezeEndTick', 'endTick', 'winner'].filter(field =>
      rounds.every(r => r?.[field] == null || r[field] === '')
    );
    if (fields.length) add({ code: 'missing_round_fields', fields });
    if (rounds.every(r => !r?.roster || !Object.keys(r.roster).length)) add({ code: 'missing_rosters' });
  }

  if (rounds.length && !kills.length) add({ code: 'no_kills' });
  if (kills.length) {
    const fields = ['tick', 'round', 'attacker', 'victim', 'weapon'].filter(field =>
      kills.every(k => k?.[field] == null || k[field] === '')
    );
    if (fields.length) add({ code: 'missing_kill_fields', fields });
  }

  const missingArrays = ['damage', 'shots', 'throws', 'blinds', 'grenades', 'bomb', 'fireBullets'].filter(key => !Array.isArray(extracted[key]));
  if (missingArrays.length) add({ code: 'missing_event_shape', fields: missingArrays });

  // player_blind and bullet_damage are intentionally not required: tested CS2 GOTV demos omit
  // player_blind (client/game state carries flash duration) and use fire_bullets instead of the
  // legacy bullet_damage event. Missing/empty fireBullets extraction is still checked below.

  const rawOf = name => raw.filter(event => event && event.event_name === name);
  const rawNames = new Set(raw.map(event => event && event.event_name).filter(Boolean));

  // A normal demo always has these events. If the parser returns none of them, the event names or
  // the parser's event mapping likely changed.
  if (players.length || rounds.length || kills.length) {
    const expected = ['round_start', 'round_freeze_end', 'round_end', 'player_death'];
    if (kills.length) expected.push('player_hurt', 'weapon_fire');
    const missing = expected.filter(name => !rawNames.has(name));
    if (missing.length) add({ code: 'missing_events', events: missing });
  }

  // Field-level checks only run on events that were actually returned, so a missing event is reported
  // once as missing_events rather than as several field issues.
  const missingEventFields = (name, fields, isMissing) => {
    const rows = rawOf(name);
    if (!rows.length) return;
    const bad = fields.filter(field => rows.every(event => isMissing(field, event)));
    if (bad.length) add({ code: 'missing_event_fields', event: name, fields: bad });
  };
  const absent = (field, event) => event[field] == null || event[field] === '';
  const absentSid = (field, event) => event[field] == null || event[field] === '' || event[field] === '0' || event[field] === 0;
  missingEventFields('player_death', ['tick', 'user_steamid', 'weapon'], (field, event) =>
    field === 'user_steamid' ? absentSid(field, event) : absent(field, event)
  );
  missingEventFields('player_hurt', ['user_steamid', 'dmg_health'], (field, event) =>
    field === 'user_steamid' ? absentSid(field, event) : absent(field, event)
  );
  missingEventFields('weapon_fire', ['user_steamid', 'weapon'], (field, event) =>
    field === 'user_steamid' ? absentSid(field, event) : absent(field, event)
  );
  missingEventFields('round_start', ['tick'], absent);
  missingEventFields('round_freeze_end', ['tick'], absent);
  missingEventFields('round_end', ['tick', 'winner'], absent);

  // parseTicks drops unknown property names silently; if the parser stops exposing a property the
  // demo extraction relies on, report it even though the parse call itself succeeded.
  if (tickProbe && Array.isArray(tickProbe.props) && Array.isArray(tickProbe.observed) && tickProbe.observed.length) {
    const observed = new Set(tickProbe.observed);
    const missingProps = tickProbe.props.filter(prop => !observed.has(prop));
    if (missingProps.length) add({ code: 'missing_tick_props', fields: missingProps });
  }

  if (rawOf('player_hurt').length && Array.isArray(extracted.damage) && !extracted.damage.length) add({ code: 'no_damage' });
  if (rawOf('weapon_fire').length && kills.length && Array.isArray(extracted.shots) && !extracted.shots.length) add({ code: 'no_shots' });
  if (rawOf('fire_bullets').length && Array.isArray(extracted.fireBullets) && !extracted.fireBullets.length) add({ code: 'no_fire_bullets' });

  return {
    level: issues.length ? 'warn' : 'ok',
    issues,
    header: headerInfo
  };
}

// The main-process view of all parser issues: hard failures plus successful parses whose health check
// found missing/incomplete facts. Copied demos are reported once (the newest scanned path wins).
function buildParserHealthState({ demos = [], getFailure = () => null, getHealth = () => null, parser = {} } = {}) {
  const items = [];
  const seen = new Set();
  for (const demo of demos) {
    if (!demo || seen.has(demo.id)) continue;
    seen.add(demo.id);
    const failure = getFailure(demo.id);
    const health = getHealth(demo.id);
    if (failure) {
      items.push({
        key: `failure:${demo.id}`,
        id: demo.id,
        kind: 'failure',
        path: demo.path,
        name: demo.name,
        customName: demo.customName || null,
        map: failure.map || health?.header?.map || null,
        error: failure.error || '',
        patchVersion: failure.patchVersion || health?.header?.patchVersion || null,
        gameDirectory: failure.gameDirectory || health?.header?.gameDirectory || null,
        issues: []
      });
      continue;
    }
    if (health && health.level === 'warn' && Array.isArray(health.issues) && health.issues.length) {
      items.push({
        key: `warning:${demo.id}`,
        id: demo.id,
        kind: 'warning',
        path: demo.path,
        name: demo.name,
        customName: demo.customName || null,
        map: health.header?.map || null,
        patchVersion: health.header?.patchVersion || null,
        gameDirectory: health.header?.gameDirectory || null,
        issues: health.issues
      });
    }
  }
  return { parser: { source: parser.source || '', build: parser.build || '' }, items };
}

module.exports = { checkParseHealth, buildParserHealthState };
