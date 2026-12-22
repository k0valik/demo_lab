// Runs every test file in tests/ with Node's built-in runner. Passing a directory does not work
// across supported Node versions, and bare `node --test` would also discover ignored local clones.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const dir = path.join(__dirname, '..', 'tests');
const files = fs
  .readdirSync(dir)
  .filter(name => name.endsWith('.test.js'))
  .sort()
  .map(name => path.join(dir, name));
const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
process.exit(result.status ?? 1);
