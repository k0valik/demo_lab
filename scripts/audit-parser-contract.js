#!/usr/bin/env node
// Read-only audit of DemoLab's demoparser event/property contract.
//
// Static mode (default): validates the committed machine-readable fixture against the pinned
// parser commit and, when a local upstream clone is present (gitignored `upstream/demoparser` or
// `--upstream <dir>`), against parser source/tests.
// Local mode (`--demo-dir <dir>` / `--local-demos`): also runs the requested events/tick
// properties/parsePlayerInfo against real demos and checks the fixture's confirmed/absent/status
// claims. Aggregate counts only; no player names, SteamIDs or raw demo rows are written.
//
// Usage:
//   node scripts/audit-parser-contract.js [--json] [--out <file>] [--upstream <dir>]
//   node scripts/audit-parser-contract.js --demo-dir <dir> [--json]
const fs = require('fs');
const path = require('path');
const { resolveDemoPaths } = require('../src/lib/realDemoValidation');

const ROOT = path.join(__dirname, '..');
const DEFAULT_FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'parser-contract', 'demoparser-contract.json');
const USAGE =
  'Usage: node scripts/audit-parser-contract.js [--fixture <file>] [--upstream <dir>] [--demo-dir <dir>] [--demo <file>]...\n' +
  '       [--local-demos] [--json] [--out <file>]\n' +
  'Read-only: validates the parser contract fixture, pinned upstream source and optional local demo behavior.';

function parseArgs(argv) {
  const out = {
    fixture: DEFAULT_FIXTURE,
    upstream: null,
    json: false,
    out: null,
    help: false,
    demoArgs: []
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--json') out.json = true;
    else if (a === '--fixture' || a === '--upstream' || a === '--out') {
      const v = argv[++i];
      if (!v || v.startsWith('--')) throw new Error(`Missing value for ${a}`);
      if (a === '--fixture') out.fixture = v;
      else if (a === '--upstream') out.upstream = v;
      else out.out = v;
    } else if (a === '--local-demos' || a === '--local' || a === '--demo' || a === '--demo-dir') {
      out.demoArgs.push(a);
      if (a === '--demo' || a === '--demo-dir') {
        const v = argv[++i];
        if (!v || v.startsWith('--')) throw new Error(`Missing value for ${a}`);
        out.demoArgs.push(v);
      }
    } else if (a.startsWith('-')) throw new Error(`Unknown argument: ${a}`);
    else out.demoArgs.push(a);
  }
  return out;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function functionBlock(source, fnName) {
  const start = source.indexOf(`pub fn ${fnName}`);
  if (start < 0) return '';
  const next = source.indexOf('pub fn ', start + 1);
  return source.slice(start, next < 0 ? source.length : next);
}

function auditStatic({ fixture, upstreamDir = null, root = ROOT } = {}) {
  const errors = [];
  const warnings = [];
  const checks = {
    pin: false,
    upstream: false,
    propertiesFound: 0,
    customEventFieldsFound: 0,
    e2eEventsFound: 0
  };
  if (!fixture || fixture.schema !== 'demolab.parser-contract' || fixture.schemaVersion !== 1) {
    errors.push({ code: 'fixture_schema_invalid', message: 'fixture must be demolab.parser-contract v1' });
    return { checks, errors, warnings };
  }
  let pinned = '';
  try {
    pinned = fs.readFileSync(path.join(root, fixture.parser.baseCommitFile), 'utf8').trim();
  } catch (error) {
    errors.push({ code: 'base_commit_unreadable', message: error.message });
  }
  if (pinned && pinned !== fixture.parser.pinnedCommit) {
    errors.push({ code: 'pin_mismatch', expected: fixture.parser.pinnedCommit, actual: pinned });
  } else if (pinned) checks.pin = true;

  const dir = upstreamDir || path.join(root, 'upstream', 'demoparser');
  if (!fs.existsSync(dir)) {
    warnings.push({ code: 'upstream_missing', message: 'local upstream clone not present; skipping source-level checks' });
    return { checks, errors, warnings };
  }
  const read = rel => {
    const file = path.join(dir, rel);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  };
  const maps = read(path.join('src', 'parser', 'src', 'maps.rs'));
  const gameEvents = read(path.join('src', 'parser', 'src', 'second_pass', 'game_events.rs'));
  const collect = read(path.join('src', 'parser', 'src', 'second_pass', 'collect_data.rs'));
  const e2e = read(path.join('src', 'parser', 'src', 'e2e_test.rs'));
  if (!maps || !gameEvents) {
    warnings.push({ code: 'upstream_source_missing', message: `expected parser source files not found in ${dir}` });
    return { checks, errors, warnings };
  }
  checks.upstream = true;
  // Exact pinned commit check when the clone has git metadata (read-only).
  try {
    const head = fs.readFileSync(path.join(dir, '.git', 'HEAD'), 'utf8').trim();
    let commit = head;
    if (head.startsWith('ref: ')) {
      const ref = head.slice(5).trim();
      const packed = fs.readFileSync(path.join(dir, '.git', 'packed-refs'), 'utf8');
      const line = packed.split(/\r?\n/).find(l => l.endsWith(` ${ref}`));
      if (line) commit = line.split(' ')[0];
      else {
        const loose = path.join(dir, '.git', ref);
        if (fs.existsSync(loose)) commit = fs.readFileSync(loose, 'utf8').trim();
      }
    }
    if (/^[0-9a-f]{40}$/.test(commit) && commit !== fixture.parser.pinnedCommit) {
      warnings.push({ code: 'upstream_commit_differs', expected: fixture.parser.pinnedCommit, actual: commit });
    }
  } catch {}
  for (const prop of fixture.tickProperties || []) {
    if (maps.includes(`"${prop.name}"`)) checks.propertiesFound++;
    else errors.push({ code: 'property_not_in_source', property: prop.name });
  }
  if (!collect.includes('Variant::F32(self.net_tick as f32 / 64.0)')) {
    errors.push({ code: 'game_time_formula_unexpected', message: 'collect_data.rs game_time formula changed' });
  }
  const customFunctions = {
    round_start: 'create_custom_event_round_start',
    round_end: 'create_custom_event_round_end',
    fire_bullets: 'create_custom_event_fire_bullets',
    server_cvar: 'create_custom_event_parse_convars'
  };
  for (const event of fixture.events || []) {
    const fnName = customFunctions[event.name];
    if (!fnName) continue;
    const block = functionBlock(gameEvents, fnName);
    if (!block) {
      errors.push({ code: 'custom_event_generator_missing', event: event.name, function: fnName });
      continue;
    }
    for (const field of event.fields || []) {
      // Player-extra fields (user_*/attacker_*/assister_*/victim_*) are synthesized by find_extra
      // / find_extra_props_events, not literal EventField names in the custom generator.
      if (/^(user|attacker|assister|victim)_/.test(field.name)) continue;
      if (block.includes(`"${field.name}"`)) checks.customEventFieldsFound++;
      else errors.push({ code: 'custom_event_field_not_in_source', event: event.name, field: field.name });
    }
  }
  // Upstream e2e tests cover several events that are absent on the local GOTV corpus.
  for (const event of fixture.events || []) {
    if (!/upstream e2e_test\.rs/i.test(event.source || '')) continue;
    if (e2e.includes(`"${event.name}"`)) checks.e2eEventsFound++;
    else errors.push({ code: 'e2e_event_not_in_source', event: event.name });
  }
  return { checks, errors, warnings };
}

function probeLocal({ fixture, files = [], parser = require('../src/lib/parser') } = {}) {
  const errors = [];
  const warnings = [];
  const eventNames = (fixture.events || []).map(e => e.name);
  const props = (fixture.tickProperties || []).map(p => p.name);
  const eventAgg = {};
  for (const name of eventNames) eventAgg[name] = { demos: 0, rows: 0, fields: {} };
  const propAgg = {};
  for (const name of props) propAgg[name] = { demos: 0, nonnull: 0, total: 0, types: {} };
  let playerInfoFields = new Set();
  let playerInfoDemos = 0;
  let unknownProp = null;

  for (const file of files) {
    const events = parser.parseEvents(file, eventNames, ['X', 'Y', 'Z', 'team_num', 'pitch', 'yaw'], ['is_warmup_period']);
    const byEvent = new Map();
    for (const event of events || []) {
      if (!byEvent.has(event.event_name)) byEvent.set(event.event_name, []);
      byEvent.get(event.event_name).push(event);
    }
    for (const name of eventNames) {
      const rows = byEvent.get(name) || [];
      if (!rows.length) continue;
      const agg = eventAgg[name];
      agg.demos++;
      agg.rows += rows.length;
      for (const row of rows) {
        for (const key of Object.keys(row)) {
          const entry = (agg.fields[key] ||= { seen: 0, nonnull: 0, types: {} });
          entry.seen++;
          const value = row[key];
          if (value !== null && value !== undefined && value !== '') entry.nonnull++;
          const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
          entry.types[type] = (entry.types[type] || 0) + 1;
        }
      }
    }
    let maxTick = 100000;
    try {
      const ends = parser.parseEvents(file, ['round_end'], [], []);
      if (Array.isArray(ends) && ends.length) maxTick = Math.max(...ends.map(e => (Number.isFinite(e.tick) ? e.tick : 0)));
    } catch {}
    const ticks = [Math.max(1, Math.floor(maxTick * 0.1)), Math.max(2, Math.floor(maxTick * 0.5)), maxTick];
    const rows = parser.parseTicks(file, props, ticks);
    if (Array.isArray(rows) && rows.length) {
      for (const prop of props) {
        if (!Object.prototype.hasOwnProperty.call(rows[0], prop)) continue;
        const agg = propAgg[prop];
        agg.demos++;
        for (const row of rows) {
          agg.total++;
          const value = row[prop];
          if (value !== null && value !== undefined && value !== '') agg.nonnull++;
          const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
          agg.types[type] = (agg.types[type] || 0) + 1;
        }
      }
    }
    const info = parser.parsePlayerInfo(file);
    if (Array.isArray(info) && info.length) {
      playerInfoDemos++;
      for (const key of Object.keys(info[0])) playerInfoFields.add(key);
    }
    if (!unknownProp) {
      try {
        const sample = parser.parseTicks(file, ['definitely_not_a_prop'], [ticks[0]]);
        unknownProp = sample?.[0] ? Object.keys(sample[0]).sort() : [];
      } catch (error) {
        unknownProp = { error: error.message };
      }
    }
  }

  // Validate the fixture's confirmed/absent/always-null claims against observed behavior.
  for (const event of fixture.events || []) {
    const observed = eventAgg[event.name];
    const absent = /^absent-local/.test(event.status || '');
    if (!absent && event.status === 'confirmed-local' && files.length && observed.rows === 0) {
      errors.push({ code: 'fixture_event_missing_locally', event: event.name, status: event.status });
    }
    if (absent && observed.rows > 0) {
      errors.push({ code: 'fixture_absent_event_present_locally', event: event.name, rows: observed.rows });
    }
    if (observed.rows > 0) {
      for (const field of event.fields || []) {
        const seen = observed.fields[field.name];
        if (!seen) {
          errors.push({ code: 'consumed_field_missing_locally', event: event.name, field: field.name });
          continue;
        }
        if (field.status === 'always-null-local' && seen.nonnull > 0) {
          errors.push({ code: 'fixture_always_null_field_has_value', event: event.name, field: field.name, nonnull: seen.nonnull });
        }
        if (field.status === 'confirmed' && seen.nonnull === 0) {
          errors.push({ code: 'fixture_confirmed_field_all_null', event: event.name, field: field.name });
        }
      }
    }
  }
  for (const prop of fixture.tickProperties || []) {
    const observed = propAgg[prop.name];
    if (files.length && observed.demos === 0) {
      errors.push({ code: 'fixture_property_missing_locally', property: prop.name });
    } else if (files.length && prop.status === 'confirmed' && observed.nonnull === 0) {
      errors.push({ code: 'fixture_property_all_null', property: prop.name });
    }
  }
  const expectedPlayerInfo = fixture.playerInfo?.fields || [];
  for (const field of expectedPlayerInfo) {
    if (playerInfoDemos && !playerInfoFields.has(field)) errors.push({ code: 'player_info_field_missing', field });
  }
  if (unknownProp && !unknownProp.error) {
    const extra = unknownProp.filter(key => !['name', 'steamid', 'tick'].includes(key));
    if (extra.length) warnings.push({ code: 'unknown_prop_behavior_changed', keys: unknownProp });
  }
  return {
    observed: {
      demos: files.length,
      events: Object.fromEntries(eventNames.map(name => [name, { demos: eventAgg[name].demos, rows: eventAgg[name].rows }])),
      properties: Object.fromEntries(props.map(name => [name, { demos: propAgg[name].demos, nonnull: propAgg[name].nonnull, total: propAgg[name].total, types: propAgg[name].types }])),
      playerInfo: { demos: playerInfoDemos, fields: [...playerInfoFields].sort() },
      unknownPropColumns: unknownProp
    },
    errors,
    warnings
  };
}

function auditParserContract({ fixturePath = DEFAULT_FIXTURE, upstream = null, files = [], parser, root = ROOT } = {}) {
  let fixture;
  try {
    fixture = readJson(fixturePath);
  } catch (error) {
    return { audit: 'parser-contract', generatedAt: new Date().toISOString(), ok: false, errors: [{ code: 'fixture_unreadable', message: error.message }], warnings: [] };
  }
  const staticResult = auditStatic({ fixture, upstreamDir: upstream, root });
  const local = files.length ? probeLocal({ fixture, files, parser }) : null;
  const warnings = [...staticResult.warnings, ...(local?.warnings || [])];
  const errors = [...staticResult.errors, ...(local?.errors || [])];
  return {
    audit: 'parser-contract',
    generatedAt: new Date().toISOString(),
    fixture: path.relative(root, fixturePath) || fixturePath,
    parserPin: fixture.parser.pinnedCommit,
    static: staticResult.checks,
    local: local?.observed || null,
    fixtureCounts: {
      events: (fixture.events || []).length,
      tickProperties: (fixture.tickProperties || []).length,
      discrepancies: (fixture.discrepancies || []).length
    },
    errors,
    warnings,
    ok: errors.length === 0
  };
}

function formatSummary(report) {
  const lines = [
    `Parser contract audit: pin ${report.parserPin || '?'}, ${report.fixtureCounts?.events || 0} events, ` +
      `${report.fixtureCounts?.tickProperties || 0} tick props, ${report.errors.length} error(s), ${report.warnings.length} warning(s)`
  ];
  if (report.static) {
    lines.push(
      `  static: pin=${report.static.pin} upstream=${report.static.upstream} props ${report.static.propertiesFound} ` +
        `custom fields ${report.static.customEventFieldsFound} e2e events ${report.static.e2eEventsFound}`
    );
  }
  if (report.local) lines.push(`  local: ${report.local.demos} demo(s), playerInfo fields ${report.local.playerInfo.fields.join('/')}`);
  for (const warning of report.warnings) lines.push(`  warning ${warning.code}: ${warning.message || warning.property || warning.event || ''}`);
  for (const error of report.errors) lines.push(`  ERROR ${error.code}: ${error.message || error.property || error.event || error.field || ''}`);
  return lines.join('\n');
}

function main(argv = process.argv.slice(2), env = process.env) {
  let options;
  try {
    options = parseArgs(argv);
    if (options.help) {
      console.log(USAGE);
      return 0;
    }
  } catch (error) {
    console.error(error.message);
    console.error(USAGE);
    return 2;
  }
  let files = [];
  if (options.demoArgs.length || env.DEMOLAB_REAL_DEMO || env.DEMOLAB_REAL_DEMOS) {
    try {
      files = resolveDemoPaths({ argv: options.demoArgs, env, repoRoot: ROOT });
    } catch (error) {
      console.error(error.message);
      return 2;
    }
  }
  const report = auditParserContract({ fixturePath: path.resolve(options.fixture), upstream: options.upstream, files });
  if (options.out) {
    const outPath = path.resolve(options.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
  }
  if (options.json) console.log(JSON.stringify(report, null, 2));
  else console.log(formatSummary(report));
  return report.ok ? 0 : 1;
}

if (require.main === module) process.exit(main());

module.exports = { main, parseArgs, auditParserContract, auditStatic, probeLocal, formatSummary };
