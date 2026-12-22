// Loads the demo parser. Prefers our own platform build in vendor/demoparser2 (LaihoE/demoparser
// pinned in vendor/demoparser2/BASE_COMMIT, built by the Parser workflow) and falls back to the
// official npm package. DEMOLAB_PARSER=npm forces the npm package (used for regression tests).
const path = require('path');
const fs = require('fs');

const VENDORED = {
  win32: 'demoparser2.win32-x64-msvc.node',
  linux: 'demoparser2.linux-x64-gnu.node'
};

function vendoredPath() {
  const name =
    process.platform === 'win32' && process.arch === 'x64'
      ? VENDORED.win32
      : process.platform === 'linux' && process.arch === 'x64'
        ? VENDORED.linux
        : null;
  return name ? path.join(__dirname, '..', '..', 'vendor', 'demoparser2', name) : null;
}

function load() {
  const vendored = vendoredPath();
  if (process.env.DEMOLAB_PARSER !== 'npm' && vendored && fs.existsSync(vendored)) {
    try {
      return { parser: require(vendored), source: 'vendored' };
    } catch {}
  }
  return { parser: require('@laihoe/demoparser2'), source: 'npm' };
}

const { parser, source } = load();
module.exports = parser;
module.exports.source = source;
