// Loads the demo parser. Prefers our own build in vendor/demoparser2 (LaihoE/demoparser pinned in
// vendor/demoparser2/BASE_COMMIT, built by the Parser workflow) and falls back to the official npm
// package. DEMOLAB_PARSER=npm forces the npm package (used for regression tests).
const path = require('path');
const fs = require('fs');

const VENDORED = path.join(__dirname, '..', '..', 'vendor', 'demoparser2', 'demoparser2.win32-x64-msvc.node');

function load() {
  if (process.env.DEMOLAB_PARSER !== 'npm' && fs.existsSync(VENDORED)) {
    try {
      return { parser: require(VENDORED), source: 'vendored' };
    } catch {}
  }
  return { parser: require('@laihoe/demoparser2'), source: 'npm' };
}

const { parser, source } = load();
module.exports = parser;
module.exports.source = source;
