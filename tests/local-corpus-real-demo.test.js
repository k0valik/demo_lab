const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { resolveDemoPaths } = require('../src/lib/realDemoValidation');
const { validateLocalCorpus } = require('../scripts/validate-local-corpus');
const { auditRadars } = require('../scripts/audit-radars');

const root = path.resolve(__dirname, '..');
const realFiles = resolveDemoPaths({ argv: [], env: process.env, repoRoot: root });
const cacheDir = process.env.DEMOLAB_CORPUS_CACHE || null;

test(
  'opt-in local corpus audit covers every supplied demo map with bundled radar metadata',
  {
    skip: realFiles.length ? false : 'Set DEMOLAB_REAL_DEMO or DEMOLAB_REAL_DEMOS (use "local" for repo demos/) to run against real demos',
    timeout: 60000
  },
  () => {
    const report = auditRadars({ files: realFiles, positions: false });
    assert.equal(report.ok, true, JSON.stringify(report.errors));
    assert.ok(report.demoMaps.length > 0);
    assert.equal(report.demoMaps.every(map => map.resolved), true);
    assert.equal(report.demoMaps.every(map => map.lowerBelow === null || map.lowerImage), true);
    assert.equal(JSON.stringify(report.demos).includes('.dem'), false, 'audit report must not include demo filenames');
  }
);

test(
  'opt-in local corpus harness validates supplied real demos with a sanitized report',
  {
    skip: realFiles.length ? false : 'Set DEMOLAB_REAL_DEMO or DEMOLAB_REAL_DEMOS (use "local" for repo demos/) to run against real demos',
    timeout: 1800000
  },
  t => {
    const report = validateLocalCorpus({ files: realFiles, cacheDir, aim: false, baseline: false, track: false });
    t.diagnostic(
      `local corpus: ${report.totals.demos} demo(s), ${report.totals.candidates} candidates, ` +
        `${report.errors.length} errors, ${report.elapsedMs}ms`
    );
    assert.equal(report.ok, true, JSON.stringify(report.errors.slice(0, 3)));
    for (const demo of report.demos) {
      assert.equal(demo.error, undefined, JSON.stringify(demo.error));
      assert.equal(demo.health.level, 'ok');
      assert.ok(demo.candidates.pool > 0);
      assert.equal(demo.stats.invalidRows, 0);
      assert.equal(demo.handoff.valid, true);
      assert.equal(demo.radar.resolved, true);
      assert.equal(demo.positions.outOfBoundsX, 0);
      assert.equal(demo.positions.outOfBoundsY, 0);
    }
    const serialized = JSON.stringify(report);
    assert.doesNotMatch(serialized, /7656119\d{10}/, 'no SteamID64 values in report');
    assert.doesNotMatch(serialized, /\.dem\b/i, 'no demo filenames in report');
    assert.doesNotMatch(serialized, /\/home\//, 'no local paths in report');
  }
);
