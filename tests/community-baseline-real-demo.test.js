const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { resolveDemoPaths } = require('../src/lib/realDemoValidation');
const { extractDemo } = require('../src/lib/demo');
const { extractIntegrity } = require('../src/lib/integrity');
const { loadGeometry } = require('../src/lib/geometry');
const { AIM_VERSION } = require('../src/lib/aim');
const { buildBaseline, deriveReviewEvents, baselineSummary } = require('../src/lib/communityBaseline');

const root = path.resolve(__dirname, '..');
const realFiles = resolveDemoPaths({ argv: [], env: process.env, repoRoot: root });
const geometryDir = process.env.DEMOLAB_GEOMETRY_DIR || null;

test(
  'opt-in real-demo community baseline and review flags validate on supplied demos',
  {
    skip: realFiles.length ? false : 'Set DEMOLAB_REAL_DEMO or DEMOLAB_REAL_DEMOS (use "local" for repo demos/) to run against real demos',
    timeout: 3600000
  },
  async t => {
    const geoms = new Map();
    const demos = [];
    for (const file of realFiles) {
      const { core } = extractDemo(file);
      const geometry =
        geometryDir && fs.existsSync(path.join(geometryDir, `${core.map}.mesh`))
          ? geoms.get(core.map) || (geoms.set(core.map, loadGeometry(geometryDir, core.map)), geoms.get(core.map))
          : null;
      const { aim } = extractIntegrity(file, core, { geometry, lowEnd: false });
      assert.equal(aim.version, AIM_VERSION);
      demos.push({ id: path.basename(file), file, core, aim });
    }
    const baseline = buildBaseline({ demos: demos.map(d => ({ id: d.id, core: d.core, aim: d.aim })) });
    const summary = baselineSummary(baseline);
    assert.equal(summary.version, baseline.version);
    assert.equal(summary.geometryOnly, true);
    assert.equal(summary.localOnly, true);
    assert(summary.sampleCounts.reaction > 0, 'baseline has reaction samples');
    assert(summary.playerMatch.reaction.n > 0, 'baseline has player-match reaction distribution');
    let totalFlags = 0;
    for (const d of demos) {
      const flags = deriveReviewEvents({ baseline, demoId: d.id, core: d.core, aim: d.aim });
      totalFlags += flags.length;
      for (const flag of flags) {
        assert(flag.id && flag.playerSteamid && flag.round > 0);
        assert(flag.signals.length >= 2);
        assert(flag.provenance.visibility === 'geometry');
        assert(flag.provenance.localOnly === true);
        assert(flag.clipLimits.startTick <= flag.actionStartTick);
        assert(flag.actionEndTick <= flag.clipLimits.endTick);
        assert(!/cheater|ban/i.test(flag.summary));
      }
      t.diagnostic(`${d.id}: ${d.aim.los ? 'geometry' : 'radar'} flags=${flags.length}`);
    }
    t.diagnostic(
      `baseline: ${summary.demos.geometry}/${summary.demos.total} geometry demos, ${summary.playerMatches} player-matches, reaction n=${summary.sampleCounts.reaction}, flags=${totalFlags}`
    );
  }
);
