// Sweeps soft coverage penalties for highlight selection against the local gitignored evaluated pool.
//
// Usage:
//   node scripts/highlight-eval.js --top 80 --review 30 --evidence 60
//   node scripts/highlight-tune.js

const fs = require('fs');
const path = require('path');
const { selectCandidates } = require('../src/lib/highlightRanking');

const candidatesFile = path.resolve(__dirname, '..', 'eval', 'candidates.json');
if (!fs.existsSync(candidatesFile)) {
  console.error(`Missing ${path.relative(process.cwd(), candidatesFile)}. Run node scripts/highlight-eval.js first.`);
  process.exit(1);
}
const data = JSON.parse(fs.readFileSync(candidatesFile, 'utf8'));

for (const primaryPenalty of [2, 4, 6, 8, 10]) {
  for (const playerPenalty of [4, 6]) {
    const rv = selectCandidates(data.candidates, { limit: 30, primaryPenalty, playerPenalty });
    const prim = {};
    const people = {};
    const demos = {};
    for (const c of rv) {
      prim[c.primary] = (prim[c.primary] || 0) + 1;
      const p = c.player.person;
      people[p] = (people[p] || 0) + 1;
      demos[c.demo.map] = (demos[c.demo.map] || 0) + 1;
    }
    console.log('primaryPenalty', primaryPenalty, 'playerPenalty', playerPenalty, 'prim', prim, 'people', people, 'demos', demos);
  }
}
