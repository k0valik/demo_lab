// Persistent evaluation harness for the highlight recommendation design.
//
// Reads local .dem files, reconstructs event-indexed round state with the pinned parser, and writes
// deterministic candidate JSON + a Markdown dossier shortlist under the local (gitignored) eval/
// directory. This is deliberately not the final ranker: candidates are evidence dossiers, sorted in
// the shortlist by a transparent triage helper only so we can inspect promising ones first.
//
// Usage:
//   node scripts/highlight-eval.js [--demos demos] [--roster eval/roster.json] [--out eval] [--top 80]
//
// Roster file shape:
//   { "people": [{ "name": "k0valik", "accounts": ["7656119...", "7656119..."] }, ...] }
//
// Generated artifacts are local and disposable; do not commit demo files, roster IDs or eval outputs.

const fs = require('fs');
const path = require('path');
const parser = require('../src/lib/parser');
const { extractDemo } = require('../src/lib/demo');
const { fingerprint } = require('../src/lib/store');
const { VERSION, SNAPSHOT_PROPS, snapshotTicks, indexSnapshots, buildCandidates, triageValue } = require('../src/lib/highlightCandidates');

function parseArgs(argv) {
  const args = { demos: 'demos', roster: path.join('eval', 'roster.json'), out: 'eval', top: 80 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const value = argv[i + 1];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
    i++;
    if (key === 'top') args.top = Number(value);
    else if (['demos', 'roster', 'out'].includes(key)) args[key] = value;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isInteger(args.top) || args.top < 1) throw new Error('--top must be a positive integer');
  return args;
}

function loadRoster(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const people = Array.isArray(raw.people) ? raw.people : [];
  if (!people.length) throw new Error(`Roster file has no people: ${file}`);
  const byAccount = new Map();
  for (const person of people) {
    const name = String(person.name || '').trim();
    const accounts = Array.isArray(person.accounts) ? person.accounts : [];
    if (!name || !accounts.length) continue;
    for (const account of accounts) {
      const id = String(account).trim();
      if (id) byAccount.set(id, { person: name, name });
    }
  }
  if (!byAccount.size) throw new Error(`Roster file has no SteamID64 accounts: ${file}`);
  return { people, byAccount };
}

function findDemos(dir) {
  if (!fs.existsSync(dir)) throw new Error(`Demos directory not found: ${dir}`);
  return fs
    .readdirSync(dir)
    .filter(name => name.endsWith('.dem'))
    .sort()
    .map(name => path.join(dir, name));
}

function demoStats(candidates) {
  const byPrimary = {};
  const byPerson = {};
  for (const c of candidates) {
    byPrimary[c.primary] = (byPrimary[c.primary] || 0) + 1;
    const key = c.player.person || c.player.name;
    byPerson[key] = (byPerson[key] || 0) + 1;
  }
  return { byPrimary, byPerson };
}

function formatKill(k) {
  const flags = [];
  if (k.headshot) flags.push('HS');
  if (k.wallbang) flags.push('wallbang');
  if (k.smoke) flags.push('smoke');
  if (k.noscope) flags.push('noscope');
  if (k.blind) flags.push('blind');
  if (k.inAir) flags.push('air');
  if (k.trade) flags.push(`trade ${k.trade.tier} ${k.trade.gapMs}ms`);
  if (k.opening) flags.push('opening');
  if (k.roundWinningKill) flags.push('round-winning');
  const hp = k.before?.attacker?.health;
  const hpTxt = Number.isFinite(hp) ? ` @${hp} HP` : '';
  return `tick ${k.tick} · ${k.attackerName} (${k.weaponName}) → ${k.victimName}${hpTxt}${flags.length ? ` [${flags.join(', ')}]` : ''}`;
}

function formatFacets(c) {
  const f = c.facets;
  const parts = [];
  if (f.clutch) {
    const x = f.clutch;
    parts.push(
      `clutch 1v${x.initialEnemies} ${x.won ? 'won' : 'lost'} (${x.killsDuring}K, ${x.initialHp}→${
        x.finalHp ?? '?'
      } HP, min ${x.minHp ?? '?'} HP, bomb ${
        x.bombPlanted ? `${x.bombRemainingSec}s left` : 'not planted'
      }, kit ${x.hasDefuser ? 'yes' : 'no'}${x.retake ? ', retake' : ''}${x.postPlant ? ', post-plant' : ''})`
    );
  }
  if (f.sequence) {
    const x = f.sequence;
    parts.push(
      `sequence ${x.killCount}K in ${(x.durationMs / 1000).toFixed(1)}s, gaps [${x.gapsMs.join(', ')}]ms${x.fast ? ', fast' : ''}`
    );
  }
  if (f.pressure) {
    const x = f.pressure;
    const bits = [];
    if (x.lowHp) bits.push(x.criticalHp ? 'critical HP' : 'low HP');
    if (x.outnumbered) bits.push('outnumbered');
    if (x.bombPressure) bits.push(`bomb pressure (${x.minBombRemainingSec}s)`);
    if (x.lastAlive) bits.push('last alive');
    if (bits.length) parts.push(`pressure: ${bits.join(', ')}`);
  }
  if (f.impact) {
    const x = f.impact;
    const bits = [];
    if (x.opening) bits.push(`opening @${(x.openingTimeMs / 1000).toFixed(1)}s`);
    if (x.trade) bits.push(`trade ${x.trade.tier} ${x.trade.gapMs}ms`);
    if (x.roundWinningKill) bits.push('round-winning kill');
    bits.push(x.roundWon ? 'round won' : 'round lost');
    parts.push(bits.join(', '));
  }
  if (f.spectacle) {
    const x = f.spectacle;
    const flags = Object.entries(x.flags)
      .filter(([key, value]) => key !== 'headshots' && value === true)
      .map(([key]) => key);
    if (flags.length || x.maxDistanceM != null) {
      parts.push(`${flags.join(', ') || 'no special flags'}${x.maxDistanceM != null ? `, max ${x.maxDistanceM}m` : ''}`);
    }
  }
  return parts;
}

function dossierMarkdown(candidates, roster, demos, top) {
  const ranked = [...candidates]
    .map(c => ({ c, triage: triageValue(c) }))
    .sort(
      (a, b) =>
        b.triage - a.triage ||
        a.c.demo.file?.localeCompare(b.c.demo.file || '') ||
        a.c.round.num - b.c.round.num ||
        a.c.actionWindow.startTick - b.c.actionWindow.startTick
    );
  const lines = [];
  lines.push('# Highlight evaluation dossiers');
  lines.push('');
  lines.push(
    'Top candidates by evaluation triage only (not the final ranker). Generated by `scripts/highlight-eval.js`; local/gitignored artifact.'
  );
  lines.push('');
  lines.push(`- Candidates pool: **${candidates.length}**`);
  lines.push(`- Demos: **${demos.length}**`);
  lines.push(
    `- Roster: ${roster.people.map(p => `${p.name} (${p.accounts.length} account${p.accounts.length > 1 ? 's' : ''})`).join(', ')}`
  );
  lines.push(`- Dossier shortlist: **${Math.min(top, ranked.length)}**`);
  lines.push('');

  ranked.slice(0, top).forEach(({ c, triage }, index) => {
    const f = c.player.person && c.player.person !== c.player.name ? `${c.player.person} / ${c.player.name}` : c.player.name;
    lines.push(`## ${index + 1}. [triage ${triage}] ${c.summary} — ${c.match.map} R${c.round.num} (${f})`);
    lines.push('');
    lines.push(`- **id:** \`${c.id}\``);
    lines.push(
      `- **player:** ${f} (${c.player.steamid}) · **side:** ${c.round.side} · **score before:** ${
        c.match.scoreBefore?.T ?? 0
      }-${c.match.scoreBefore?.CT ?? 0} · **result:** ${c.round.winner} (${c.round.reason || '?'})`
    );
    lines.push(
      `- **action:** ticks ${c.actionWindow.startTick}–${c.actionWindow.endTick} (${c.actionWindow.startSec}–${c.actionWindow.endSec}s) · **clip:** ${c.clipWindow.startTick}–${c.clipWindow.endTick} (${c.clipWindow.startSec}–${c.clipWindow.endSec}s)`
    );
    lines.push(`- **tags:** ${c.tags.join(', ') || '(none)'}`);
    const facets = formatFacets(c);
    if (facets.length) lines.push(`- **facets:** ${facets.join(' | ')}`);
    lines.push(`- **evidence:** kills=${c.evidence.kills}, state=${c.evidence.state}, bomb=${c.evidence.bomb}`);
    lines.push('- **members:**');
    for (const k of c.members) lines.push(`  - ${formatKill(k)}`);
    lines.push('');
  });
  return lines.join('\n') + '\n';
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const outDir = path.resolve(args.out);
  const rosterPath = path.resolve(args.roster);
  const demosDir = path.resolve(args.demos);
  const roster = loadRoster(rosterPath);
  const files = findDemos(demosDir);
  if (!files.length) throw new Error(`No .dem files found in ${demosDir}`);

  fs.mkdirSync(outDir, { recursive: true });
  const demos = [];
  const allCandidates = [];
  let totalKills = 0;
  let totalRounds = 0;

  for (const file of files) {
    const st = fs.statSync(file);
    const demoId = fingerprint(file, st.size);
    const t0 = Date.now();
    const extracted = extractDemo(file);
    const tr = extracted.core.tickrate || 64;
    const ticks = snapshotTicks(extracted.core);
    const rows = ticks.length ? parser.parseTicks(file, SNAPSHOT_PROPS, ticks) : [];
    const snapshots = indexSnapshots(rows);
    const candidates = buildCandidates({
      demoId,
      demoFile: path.basename(file),
      core: extracted.core,
      events: extracted.events,
      snapshots,
      rosterByAccount: roster.byAccount,
      tickrate: tr
    });
    const stats = demoStats(candidates);
    demos.push({
      id: demoId,
      file: path.basename(file),
      map: extracted.core.map,
      rounds: extracted.core.rounds.length,
      kills: extracted.core.kills.length,
      trackedCandidates: candidates.length,
      snapshotRows: rows.length,
      byPrimary: stats.byPrimary,
      byPerson: stats.byPerson
    });
    totalKills += extracted.core.kills.length;
    totalRounds += extracted.core.rounds.length;
    allCandidates.push(...candidates);
    console.log(
      `${path.basename(file)}: ${extracted.core.map} · ${extracted.core.rounds.length} rounds · ${extracted.core.kills.length} kills · ${candidates.length} tracked candidates · ${Date.now() - t0}ms`
    );
  }

  const result = {
    version: VERSION,
    roster: {
      people: roster.people.map(p => ({ name: p.name, accounts: p.accounts })),
      accounts: Object.fromEntries(roster.byAccount)
    },
    demos,
    candidates: allCandidates
  };
  fs.writeFileSync(path.join(outDir, 'candidates.json'), JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(outDir, 'dossiers.md'), dossierMarkdown(allCandidates, roster, demos, args.top));

  const ranked = [...allCandidates]
    .map(c => ({ c, triage: triageValue(c) }))
    .sort((a, b) => b.triage - a.triage)
    .slice(0, Math.min(10, allCandidates.length));

  console.log('');
  console.log(`Wrote ${allCandidates.length} candidates from ${demos.length} demos (${totalRounds} rounds, ${totalKills} kills).`);
  console.log(`- ${outDir}/candidates.json`);
  console.log(`- ${outDir}/dossiers.md (top ${Math.min(args.top, allCandidates.length)})`);
  if (ranked.length) {
    console.log('');
    console.log('Top by evaluation triage (not final ranking):');
    for (const { c, triage } of ranked) {
      console.log(`  ${String(triage).padStart(3)} · ${c.demo.map} R${c.round.num} · ${c.player.person || c.player.name} · ${c.summary}`);
    }
  }
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(`highlight-eval: ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = { parseArgs, loadRoster, findDemos, dossierMarkdown };
