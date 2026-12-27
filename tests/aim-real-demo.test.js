const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { resolveDemoPaths } = require('../src/lib/realDemoValidation');
const { validateAimFacts } = require('../src/lib/aimValidation');

const root = path.resolve(__dirname, '..');
const realFiles = resolveDemoPaths({ argv: [], env: process.env, repoRoot: root });
const geometryDir = process.env.DEMOLAB_GEOMETRY_DIR || null;

test(
  'opt-in real-demo aim validation passes on supplied demos',
  {
    skip: realFiles.length ? false : 'Set DEMOLAB_REAL_DEMO or DEMOLAB_REAL_DEMOS (use "local" for repo demos/) to run against real demos',
    timeout: 1800000
  },
  async t => {
    const { extractDemo } = require('../src/lib/demo');
    const { extractIntegrity } = require('../src/lib/integrity');
    const { loadGeometry } = require('../src/lib/geometry');
    const geoms = new Map();
    for (const file of realFiles) {
      const { core } = extractDemo(file);
      const geometry =
        geometryDir && fs.existsSync(path.join(geometryDir, `${core.map}.mesh`))
          ? geoms.get(core.map) || (geoms.set(core.map, loadGeometry(geometryDir, core.map)), geoms.get(core.map))
          : null;
      const { aim } = extractIntegrity(file, core, { geometry, lowEnd: false });
      const result = validateAimFacts({ file, core, aim });
      t.diagnostic(
        `${path.basename(file)}: ${result.visibility} shots ${result.pooled.shots} hits ${result.pooled.hits} reaction ${result.pooled.reaction.median}ms TTD ${result.pooled.timeToDamage.median}ms`
      );
      assert.deepEqual(result.issues, [], `${path.basename(file)} aim invariants`);
      assert.equal(result.ok, true);
      if (geometry) assert.equal(result.visibility, 'geometry');
    }
  }
);
