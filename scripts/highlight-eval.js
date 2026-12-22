// Persistent evaluation harness for the highlight recommendation design.
//
// Reads local .dem files, reconstructs event-indexed round state with the pinned parser, computes
// existing killMoves facts, scores the moment candidates with the explainable lane ranker, and writes
// deterministic JSON + Markdown dossiers under the local (gitignored) eval/ directory. The review
// shortlist uses the same ranker/selector that will propose highlights in the app; only its
// weights/thresholds are expected to change after evaluation. A separate score-hidden evidence sample
// supports independent agent structural labeling without ranker anchoring.
//
// Usage:
//   node scripts/highlight-eval.js [--demos demos] [--roster eval/roster.json] [--out eval] [--top 80] [--review 30] [--evidence 60]
//
// Roster file shape:
//   { "people": [{ "name": "k0valik", "accounts": ["7656119...", "7656119..."] }, ...] }
//
// Generated artifacts are local and disposable; do not commit demo files, roster IDs or eval outputs.

const fs = require('fs');
const path = require('path');
const parser = require('../src/lib/parser');
const { extractDemo } = require('../src/lib/demo');
const { extractKillMoves } = require('../src/lib/killMoves');
const { fingerprint } = require('../src/lib/store');
const { VERSION, SNAPSHOT_PROPS, snapshotTicks, indexSnapshots, buildCandidates } = require('../src/lib/highlightCandidates');
const { VERSION: RANKING_VERSION, rankCandidates, selectCandidates } = require('../src/lib/highlightRanking');

function parseArgs(argv) {
  const args = { demos: 'demos', roster: path.join('eval', 'roster.json'), out: 'eval', top: 80, review: 30, evidence: 60 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const value = argv[i + 1];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
    i++;
    if (key === 'top') args.top = Number(value);
    else if (key === 'review') args.review = Number(value);
    else if (key === 'evidence') args.evidence = Number(value);
    else if (['demos', 'roster', 'out'].includes(key)) args[key] = value;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isInteger(args.top) || args.top < 1) throw new Error('--top must be a positive integer');
  if (!Number.isInteger(args.review) || args.review < 1) throw new Error('--review must be a positive integer');
  if (!Number.isInteger(args.evidence) || args.evidence < 1) throw new Error('--evidence must be a positive integer');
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
  if (k.wallbang) flags.push(k.penetrated > 1 ? `wallbang x${k.penetrated}` : 'wallbang');
  if (k.smoke) flags.push('smoke');
  if (k.noscope) flags.push('noscope');
  if (k.blind) flags.push('blind');
  if (k.inAir) flags.push('air');
  if (k.assister) flags.push(`assist ${k.assisterName || k.assister}${k.flashAssist ? ' (flash)' : ''}`);
  if (k.victimBlinded) flags.push(k.victimBlinded.bySelf ? 'victim blinded by own flash' : 'victim blinded by team flash');
  if (k.trade) flags.push(`trade ${k.trade.gapMs}ms`);
  if (k.opening) flags.push('opening');
  if (k.closing) flags.push('closing');
  if (k.roundWinningKill) flags.push('round-winning');
  const ex = k.execution;
  if (ex) {
    if (Number.isFinite(ex.sweepDeg)) flags.push(`sweep ${ex.sweepDeg}°`);
    if (Number.isFinite(ex.bulletIndex)) flags.push(ex.bulletIndex === 0 ? 'first-bullet' : `bullet #${ex.bulletIndex}`);
    if (Number.isFinite(ex.reactionMs)) flags.push(`reaction ${ex.reactionMs}ms`);
    if (ex.shot) {
      if (ex.shot.firstShotHeadshot) flags.push('first-shot HS');
      else if (ex.shot.firstShotKill) flags.push('first-shot kill');
      else if (ex.shot.firstShotHit) flags.push('first-shot hit');
      if (ex.shot.shotsInBurst > 1) flags.push(`${ex.shot.shotsInBurst} shots`);
    }
  }
  const hp = k.before?.attacker?.health;
  const hpTxt = Number.isFinite(hp) ? ` @${hp} HP` : '';
  const place = k.before?.attacker?.place ? ` @${k.before.attacker.place}` : '';
  return `tick ${k.tick} · ${k.attackerName} (${k.weaponName}) → ${k.victimName}${hpTxt}${place}${
    flags.length ? ` [${flags.join(', ')}]` : ''
  }`;
}

function formatFacets(c) {
  const f = c.facets;
  const parts = [];
  if (f.clutch) {
    const x = f.clutch;
    const bomb = x.bombPlanted ? `planted, min ${x.minBombRemainingSec ?? x.bombRemainingSec ?? '?'}s left` : 'not planted';
    parts.push(
      `clutch 1v${x.initialEnemies} ${x.won ? 'won' : 'lost'} (${x.killsDuring}K, ${x.initialHp}→${
        x.finalHp ?? '?'
      } HP, min ${x.minHp ?? '?'} HP, bomb ${bomb}, kit ${x.hasDefuser ? 'yes' : 'no'}${x.retake ? ', retake' : ''}${
        x.postPlant ? ', post-plant' : ''
      }${x.bombEnded ? `, bomb ${x.bombEnded}` : ''})`
    );
  }
  if (f.sequence) {
    const x = f.sequence;
    const fast = (c.tags || []).some(t => t.startsWith('fast_')) ? ', fast' : '';
    parts.push(`sequence ${x.killCount}K in ${(x.durationMs / 1000).toFixed(1)}s, gaps [${x.gapsMs.join(', ')}]ms${fast}`);
  }
  if (f.pressure) {
    const x = f.pressure;
    const bits = [];
    if (x.minHp != null) bits.push(`min ${x.minHp} HP`);
    if (x.outnumbered) bits.push(`outnumbered (max +${x.maxEnemyAdvantage ?? '?'})`);
    if (x.minBombRemainingSec != null) bits.push(`bomb down to ${x.minBombRemainingSec}s`);
    if (x.lastAlive) bits.push('last alive');
    if (x.damageTakenBetweenKills) bits.push(`${x.damageTakenBetweenKills} dmg between kills`);
    if (bits.length) parts.push(`pressure: ${bits.join(', ')}`);
  }
  if (f.impact) {
    const x = f.impact;
    const bits = [];
    if (x.opening) {
      const ctx = x.openingContext;
      bits.push(
        `opening @${(x.openingTimeMs / 1000).toFixed(1)}s${
          ctx ? ` (${ctx.diedAfter ? 'died after' : 'survived'}${ctx.traded ? ', traded' : ''})` : ''
        }`
      );
    }
    if (x.trade) bits.push(`trade ${x.trade.gapMs}ms with ${x.trade.teammateName || x.trade.teammate}`);
    if (x.roundWinningKill) bits.push('round-winning kill');
    else if (x.closing) bits.push('closing kill');
    bits.push(x.roundWon ? 'round won' : 'round lost');
    parts.push(bits.join(', '));
  }
  if (f.spectacle) {
    const x = f.spectacle;
    const flags = Object.entries(x.flags)
      .filter(([key, value]) => key !== 'headshots' && value === true)
      .map(([key]) => key);
    if (flags.length || x.maxDistanceM != null) {
      parts.push(
        `${flags.join(', ') || 'no special flags'}${x.maxDistanceM != null ? `, max ${x.maxDistanceM}m` : ''}${
          x.maxPenetrations >= 2 ? `, ${x.maxPenetrations} penetrations` : ''
        }`
      );
    }
  }
  if (f.utility && (f.utility.flashAssists || f.utility.blindedKills || f.utility.heKills || f.utility.molotovKills)) {
    const x = f.utility;
    const bits = [];
    if (x.flashAssists) bits.push(`${x.flashAssists} flash assist${x.flashAssists === 1 ? '' : 's'}`);
    if (x.blindedKills) bits.push(`${x.blindedKills} blinded kill${x.blindedKills === 1 ? '' : 's'}`);
    if (x.heKills) bits.push(`${x.heKills} HE kill${x.heKills === 1 ? '' : 's'}`);
    if (x.molotovKills) bits.push(`${x.molotovKills} molotov kill${x.molotovKills === 1 ? '' : 's'}`);
    parts.push(`utility: ${bits.join(', ')}`);
  }
  if (f.execution && f.execution.provenance) {
    const x = f.execution;
    const bits = [];
    if (x.maxSweepDeg != null) bits.push(`sweep max ${x.maxSweepDeg}°`);
    if (x.minReactionMs != null) bits.push(`reaction min ${x.minReactionMs}ms`);
    if (x.firstBulletKills) bits.push(`${x.firstBulletKills} first-bullet kill${x.firstBulletKills === 1 ? '' : 's'}`);
    if (x.firstBulletHeadshots) bits.push(`${x.firstBulletHeadshots} first-bullet HS`);
    if (x.shotFacts?.available) {
      if (x.shotFacts.firstShotKills)
        bits.push(`${x.shotFacts.firstShotKills} first-shot kill${x.shotFacts.firstShotKills === 1 ? '' : 's'}`);
      if (x.shotFacts.firstShotHeadshots) bits.push(`${x.shotFacts.firstShotHeadshots} first-shot HS`);
      if (x.shotFacts.minShotsBeforeFirstDamage != null) bits.push(`min ${x.shotFacts.minShotsBeforeFirstDamage} shot before first dmg`);
      if (x.shotFacts.minTimeToFirstDamageMs != null) bits.push(`min TTD ${x.shotFacts.minTimeToFirstDamageMs}ms`);
    }
    if (x.maxPenetrations != null) bits.push(`max ${x.maxPenetrations} pen`);
    if (x.maxInaccuracy != null) bits.push(`inaccuracy ${x.maxInaccuracy} rad`);
    if (bits.length) parts.push(`execution: ${bits.join(', ')}`);
  }
  return parts;
}

function hashText(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

// Deterministic evidence sample for independent agent labeling: spread across demos and primary
// shapes, but selected/ordered by a stable hash rather than ranker score or rank.
function evidenceSample(ranked, limit) {
  const buckets = new Map();
  for (const candidate of ranked) {
    const key = `${candidate.demo.id}|${candidate.primary || 'unknown'}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(candidate);
  }
  for (const list of buckets.values()) list.sort((a, b) => hashText(a.id) - hashText(b.id) || a.id.localeCompare(b.id));
  const keys = [...buckets.keys()].sort((a, b) => hashText(a) - hashText(b) || a.localeCompare(b));
  const out = [];
  let added = true;
  while (out.length < limit && added) {
    added = false;
    for (const key of keys) {
      const list = buckets.get(key);
      const next = list.shift();
      if (next) {
        out.push(next);
        added = true;
        if (out.length >= limit) break;
      }
    }
  }
  return out.sort((a, b) => hashText(a.id) - hashText(b.id) || a.id.localeCompare(b.id));
}

function dossierMarkdown(candidates, roster, demos, top, { title = 'Highlight evaluation dossiers', note = '', showScore = true } = {}) {
  const list = [...candidates].slice(0, top);
  const lines = [];
  lines.push(`# ${title}`);
  lines.push('');
  if (note) {
    lines.push(note);
    lines.push('');
  }
  lines.push(`- Candidates pool: **${candidates.length}**`);
  lines.push(`- Demos: **${demos.length}**`);
  lines.push(
    `- Roster: ${roster.people.map(p => `${p.name} (${p.accounts.length} account${p.accounts.length > 1 ? 's' : ''})`).join(', ')}`
  );
  lines.push(`- Dossier shortlist: **${Math.min(top, list.length)}**`);
  lines.push('');

  list.forEach((c, index) => {
    const f = c.player.person && c.player.person !== c.player.name ? `${c.player.person} / ${c.player.name}` : c.player.name;
    const scoreTag = showScore ? `[score ${c.score}] ` : '';
    lines.push(`## ${index + 1}. ${scoreTag}${c.summary} — ${c.match.map} R${c.round.num} (${f})`);
    lines.push('');
    lines.push(`- **id:** \`${c.id}\``);
    lines.push(
      `- **player:** ${f} (${c.player.steamid}) · **side:** ${c.round.side} · **score before:** ${
        c.match.scoreBefore?.T ?? 0
      }-${c.match.scoreBefore?.CT ?? 0} · **result:** ${c.round.winner} (${c.round.reason || '?'})`
    );
    if (showScore) {
      lines.push(`- **score:** ${c.score} — ${c.scoreBreakdown.contributions.map(x => `${x.lane} ${x.points}`).join(' + ')}`);
      if (c.scoreBreakdown.reasons.length) lines.push(`- **why:** ${c.scoreBreakdown.reasons.join(' · ')}`);
    }
    lines.push(
      `- **action:** ticks ${c.actionWindow.startTick}–${c.actionWindow.endTick} (${c.actionWindow.startSec}–${c.actionWindow.endSec}s) · **clip:** ${c.clipWindow.startTick}–${c.clipWindow.endTick} (${c.clipWindow.startSec}–${c.clipWindow.endSec}s)`
    );
    lines.push(`- **tags:** ${c.tags.join(', ') || '(none)'}`);
    const facets = formatFacets(c);
    if (facets.length) lines.push(`- **facets:** ${facets.join(' | ')}`);
    lines.push(
      `- **evidence:** kills=${c.evidence.kills}, state=${c.evidence.state}, bomb=${c.evidence.bomb}${
        c.evidence.execution ? `, execution=${c.evidence.execution}` : ''
      }${c.evidence.utility ? `, utility=${c.evidence.utility}` : ''}`
    );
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
    const moves = extractKillMoves(file, extracted.core, extracted.events.shots);
    const candidates = buildCandidates({
      demoId,
      demoFile: path.basename(file),
      core: extracted.core,
      events: extracted.events,
      snapshots,
      moves,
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

  const ranked = rankCandidates(allCandidates);
  const review = selectCandidates(ranked, { limit: args.review });
  const result = {
    version: VERSION,
    rankingVersion: RANKING_VERSION,
    roster: {
      people: roster.people.map(p => ({ name: p.name, accounts: p.accounts })),
      accounts: Object.fromEntries(roster.byAccount)
    },
    demos,
    candidates: ranked
  };
  fs.writeFileSync(path.join(outDir, 'candidates.json'), JSON.stringify(result, null, 2));
  fs.writeFileSync(
    path.join(outDir, 'dossiers.md'),
    dossierMarkdown(ranked, roster, demos, args.top, {
      title: 'Highlight evaluation dossiers',
      note: 'Ranked with the explainable lane ranker; local/gitignored artifact generated by `scripts/highlight-eval.js`.'
    })
  );
  const reviewManifest = {
    version: VERSION,
    rankingVersion: RANKING_VERSION,
    generatedBy: 'scripts/highlight-eval.js',
    entries: review.map((c, index) => ({
      number: index + 1,
      candidateId: c.id,
      score: c.score,
      scoreBreakdown: c.scoreBreakdown,
      summary: c.summary,
      primary: c.primary,
      tags: c.tags,
      demo: c.demo,
      match: c.match,
      round: c.round,
      player: c.player,
      actionWindow: c.actionWindow,
      clipWindow: c.clipWindow
    }))
  };
  fs.writeFileSync(path.join(outDir, 'review.json'), JSON.stringify(reviewManifest, null, 2));
  fs.writeFileSync(
    path.join(outDir, 'review-dossiers.md'),
    dossierMarkdown(review, roster, demos, review.length, {
      title: 'Highlight review shortlist',
      note: 'Numbered entries match `review.json`; 1-second slate numbers will use these numbers when clips are recorded.'
    })
  );
  const evidence = evidenceSample(ranked, Math.min(args.evidence, ranked.length));
  fs.writeFileSync(
    path.join(outDir, 'evidence-dossiers.md'),
    dossierMarkdown(evidence, roster, demos, evidence.length, {
      title: 'Independent evidence dossiers',
      note: 'Deterministic sample spread across demos and primary shapes, ordered by a stable hash; rank and score are hidden so agent labels are based on evidence, not the ranker.',
      showScore: false
    })
  );

  console.log('');
  console.log(`Wrote ${allCandidates.length} candidates from ${demos.length} demos (${totalRounds} rounds, ${totalKills} kills).`);
  console.log(`- ${outDir}/candidates.json (scored, ranked)`);
  console.log(`- ${outDir}/dossiers.md (top ${Math.min(args.top, ranked.length)})`);
  console.log(`- ${outDir}/review.json (${review.length}-candidate review shortlist)`);
  console.log(`- ${outDir}/review-dossiers.md`);
  console.log(`- ${outDir}/evidence-dossiers.md (${evidence.length} score-hidden evidence dossiers)`);
  console.log('');
  console.log('Top by score:');
  for (const c of ranked.slice(0, Math.min(10, ranked.length))) {
    console.log(`  ${String(c.score).padStart(3)} · ${c.demo.map} R${c.round.num} · ${c.player.person || c.player.name} · ${c.summary}`);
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

module.exports = { parseArgs, loadRoster, findDemos, dossierMarkdown, evidenceSample };
