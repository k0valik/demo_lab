// Summarizes local gitignored highlight evaluation outputs: top candidates with lane breakdowns,
// review-shortlist distribution across demos/players/primaries, and the numbered review entries.
//
// Usage:
//   node scripts/highlight-eval.js --top 80 --review 30 --evidence 60
//   node scripts/highlight-inspect.js

const fs = require('fs');
const path = require('path');

const evalDir = path.resolve(__dirname, '..', 'eval');
const candidatesFile = path.join(evalDir, 'candidates.json');
const reviewFile = path.join(evalDir, 'review.json');

for (const file of [candidatesFile, reviewFile]) {
  if (!fs.existsSync(file)) {
    console.error(`Missing ${path.relative(process.cwd(), file)}. Run node scripts/highlight-eval.js first.`);
    process.exit(1);
  }
}

const data = JSON.parse(fs.readFileSync(candidatesFile, 'utf8'));
const review = JSON.parse(fs.readFileSync(reviewFile, 'utf8'));

console.log('top 25 scores:');
for (const c of data.candidates.slice(0, 25)) {
  console.log(
    String(c.score).padStart(3),
    c.primary.padEnd(8),
    c.demo.map.padEnd(11),
    'R' + String(c.round.num).padStart(2),
    (c.player.person || '').padEnd(12),
    c.summary,
    '|',
    c.scoreBreakdown.contributions.map(x => `${x.lane}:${x.score}=${x.points}`).join(' ')
  );
}

console.log('\nreview entries by demo/player/primary:');
const demo = {};
const person = {};
const prim = {};
for (const e of review.entries) {
  demo[e.demo.map] = (demo[e.demo.map] || 0) + 1;
  const p = e.player.person;
  person[p] = (person[p] || 0) + 1;
  prim[e.primary] = (prim[e.primary] || 0) + 1;
}
console.log('demos', demo);
console.log('people', person);
console.log('primary', prim);

console.log('\nreview entries:');
for (const e of review.entries) {
  console.log(
    String(e.number).padStart(2),
    String(e.score).padStart(3),
    e.demo.map.padEnd(11),
    'R' + String(e.round.num).padStart(2),
    (e.player.person || '').padEnd(12),
    e.summary,
    '[' + e.tags.join(',') + ']'
  );
}
