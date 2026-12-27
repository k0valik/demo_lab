#!/usr/bin/env node
// Opt-in real-demo validation for the analysis/recording handoff. Reads user-provided demos only;
// never commits/downloads demos. Runs against local `demos/` with `--local-demos` or env
// `DEMOLAB_REAL_DEMOS=local`, or explicit paths via args/`DEMOLAB_REAL_DEMO`/`DEMOLAB_REAL_DEMOS`.
//
// Usage:
//   node scripts/validate-recording-demo.js --local-demos
//   node scripts/validate-recording-demo.js demos/m1.dem demos/m2.dem
//   DEMOLAB_REAL_DEMOS=local node scripts/validate-recording-demo.js
//   DEMOLAB_REAL_DEMO=/path/to/match.dem node scripts/validate-recording-demo.js
const path = require('path');
const { resolveDemoPaths, validateRealDemo, formatSummary } = require('../src/lib/realDemoValidation');

const USAGE =
  'Usage: node scripts/validate-recording-demo.js [--demo <file>]... [--demo-dir <dir>] [--local-demos] [--json] [files...]\n' +
  'Env: DEMOLAB_REAL_DEMO=<file> | DEMOLAB_REAL_DEMOS=local|<files separated by ,/newline/path delimiter>';

function main(argv = process.argv.slice(2), env = process.env) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    return 0;
  }
  const json = argv.includes('--json');
  const args = argv.filter(arg => arg !== '--json');
  let files;
  try {
    files = resolveDemoPaths({ argv: args, env });
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (!files.length) {
    if (json) console.log(JSON.stringify({ demos: [], failed: 0, elapsedMs: 0, skipped: true }, null, 2));
    else console.log('No real demos supplied; skipping. Pass --local-demos, --demo/--demo-dir or set DEMOLAB_REAL_DEMO/DEMOLAB_REAL_DEMOS=local.');
    return 0;
  }
  const started = Date.now();
  if (!json) console.log(`Validating ${files.length} real demo(s): ${files.map(file => path.basename(file)).join(', ')}`);
  const results = [];
  let failed = 0;
  for (const file of files) {
    try {
      const result = validateRealDemo(file);
      results.push(result);
      if (!json) console.log(formatSummary(result));
    } catch (error) {
      failed++;
      const message = `${path.basename(file)}: ${error.message}`;
      if (json) results.push({ file, error: error.message });
      else console.error(`FAIL ${message}`);
    }
  }
  const elapsed = Date.now() - started;
  if (json) console.log(JSON.stringify({ demos: results, failed, elapsedMs: elapsed }, null, 2));
  else console.log(`${files.length - failed}/${files.length} real demo(s) passed in ${elapsed}ms`);
  return failed ? 1 : 0;
}

if (require.main === module) process.exit(main());

module.exports = { main };
