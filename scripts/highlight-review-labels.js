// Maps a simple human labels text file (numbers from eval/review.json) to candidate IDs.
//
// Format: one or more clauses separated by ';' or '|', each with a category and numbers/ranges.
// Recommended structural labels (same vocabulary as agent triage):
//   keep 1,3,5,6
//   maybe 9,11,12
//   skip 26
//   duplicate 14
//   bad_detection 21
//
// Suffix order (`9,11 maybe`) and ranges (`10-12`) are also accepted.
// Usage:
//   node scripts/highlight-review-labels.js [--manifest eval/review.json] [--labels eval/labels.txt] [--out eval/labels.json]

const fs = require('fs');
const path = require('path');

const CATEGORY_WORDS = {
  keep: 'keep',
  maybe: 'maybe',
  skip: 'skip',
  duplicate: 'duplicate',
  dup: 'duplicate',
  bad_detection: 'bad_detection',
  'bad-detection': 'bad_detection',
  'bad detection': 'bad_detection',
  baddetection: 'bad_detection'
};
const CATEGORY_RE = /\b(keep|maybe|skip|duplicate|dup|bad[ _-]?detection)\b/gi;
const CATEGORIES = ['keep', 'maybe', 'skip', 'duplicate', 'bad_detection'];

function parseNumbers(text) {
  const numbers = [];
  const re = /(\d+)(?:\s*[-–—]\s*(\d+))?/g;
  let match;
  while ((match = re.exec(text))) {
    const start = Number(match[1]);
    const end = match[2] != null ? Number(match[2]) : start;
    if (end < start) return { error: `Invalid descending range ${match[0]}` };
    if (end - start > 200) return { error: `Range too large: ${match[0]}` };
    for (let n = start; n <= end; n++) numbers.push(n);
  }
  return { numbers };
}

function canonicalCategory(word) {
  return CATEGORY_WORDS[String(word || '').toLowerCase()] || null;
}

// Parse text into { labelsByNumber, errors }. entries is the review manifest entries array.
function parseLabels(text, entries) {
  const max = entries.length;
  const labelsByNumber = new Map();
  const errors = [];
  const lines = String(text || '').split(/\r?\n/);

  const assign = (word, numbers, lineNo, clause) => {
    const category = canonicalCategory(word);
    if (!category) {
      errors.push(`line ${lineNo}: unknown category "${word}"`);
      return;
    }
    if (!numbers.length) {
      errors.push(`line ${lineNo}: "${category}" has no clip numbers in "${clause.trim()}"`);
      return;
    }
    for (const n of numbers) {
      if (!Number.isInteger(n) || n < 1 || n > max) {
        errors.push(`line ${lineNo}: clip ${n} is outside 1..${max}`);
        continue;
      }
      const existing = labelsByNumber.get(n);
      if (existing && existing !== category) {
        errors.push(`line ${lineNo}: clip ${n} already labeled "${existing}", cannot also be "${category}"`);
        continue;
      }
      labelsByNumber.set(n, category);
    }
  };

  lines.forEach((rawLine, index) => {
    const lineNo = index + 1;
    const line = rawLine.replace(/(^|\s)(#|\/\/).*$/, '').trim();
    if (!line) return;
    for (const clause of line.split(/[;|]/)) {
      if (!clause.trim()) continue;
      const matches = [...clause.matchAll(CATEGORY_RE)];
      if (!matches.length) {
        if (/\d/.test(clause)) errors.push(`line ${lineNo}: no category word in "${clause.trim()}"`);
        continue;
      }
      if (matches.length === 1) {
        const parsed = parseNumbers(clause.replace(CATEGORY_RE, ' '));
        if (parsed.error) errors.push(`line ${lineNo}: ${parsed.error}`);
        else assign(matches[0][1], parsed.numbers, lineNo, clause);
        continue;
      }
      // Multiple categories in one clause: numbers before the first word go to the first category;
      // numbers between a category and the next category go to that category.
      const before = parseNumbers(clause.slice(0, matches[0].index));
      if (before.error) errors.push(`line ${lineNo}: ${before.error}`);
      else if (before.numbers.length) assign(matches[0][1], before.numbers, lineNo, clause);
      for (let i = 0; i < matches.length; i++) {
        const start = matches[i].index + matches[i][0].length;
        const end = i + 1 < matches.length ? matches[i + 1].index : clause.length;
        const parsed = parseNumbers(clause.slice(start, end));
        if (parsed.error) errors.push(`line ${lineNo}: ${parsed.error}`);
        else if (parsed.numbers.length) assign(matches[i][1], parsed.numbers, lineNo, clause);
      }
    }
  });

  return { labelsByNumber, errors };
}

function parseArgs(argv) {
  const args = {
    manifest: path.join('eval', 'review.json'),
    labels: path.join('eval', 'labels.txt'),
    out: path.join('eval', 'labels.json')
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const value = argv[i + 1];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
    i++;
    if (!(key in args)) throw new Error(`Unknown argument: ${arg}`);
    args[key] = value;
  }
  return args;
}

function buildLabelResult(manifest, text) {
  const entries = manifest.entries || [];
  const { labelsByNumber, errors } = parseLabels(text, entries);
  const counts = Object.fromEntries(CATEGORIES.map(c => [c, 0]));
  const labels = [];
  const unlabeled = [];
  for (const entry of entries) {
    const label = labelsByNumber.get(entry.number) || null;
    if (label) counts[label]++;
    else unlabeled.push(entry.number);
    labels.push({
      number: entry.number,
      candidateId: entry.candidateId,
      label,
      score: entry.score,
      primary: entry.primary,
      summary: entry.summary,
      demo: entry.demo,
      round: entry.round,
      player: entry.player
    });
  }
  return {
    version: 1,
    source: 'labels.txt',
    counts,
    labeled: entries.length - unlabeled.length,
    unlabeled,
    errors,
    labels
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(fs.readFileSync(path.resolve(args.manifest), 'utf8'));
  const text = fs.readFileSync(path.resolve(args.labels), 'utf8');
  const result = buildLabelResult(manifest, text);
  if (result.errors.length) {
    console.error('Label file has errors:');
    for (const error of result.errors) console.error(`- ${error}`);
    process.exitCode = 1;
    return;
  }
  const outPath = path.resolve(args.out);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(`Wrote ${outPath}: ${result.labeled}/${result.labels.length} labeled`);
  console.log(result.counts);
  if (result.unlabeled.length) console.log(`Unlabeled: ${result.unlabeled.join(', ')}`);
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(`highlight-review-labels: ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = { parseLabels, buildLabelResult, parseArgs, CATEGORIES };
