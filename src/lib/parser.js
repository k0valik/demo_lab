// Loads the demo parser. Prefers our own platform build in vendor/demoparser2 (LaihoE/demoparser
// pinned in vendor/demoparser2/BASE_COMMIT, built by the Parser workflow) and falls back to the
// official npm package. DEMOLAB_PARSER=npm forces the npm package (used for regression tests).
const path = require('path');
const { resolveParser } = require('./runtimePaths');

function vendoredPath() {
  return resolveParser({
    repoRoot: path.join(__dirname, '..', '..'),
    platform: process.platform,
    arch: process.arch,
    env: process.env
  }).path;
}

function load() {
  const info = resolveParser({
    repoRoot: path.join(__dirname, '..', '..'),
    platform: process.platform,
    arch: process.arch,
    env: process.env
  });
  if (info.source === 'vendored' && info.path) {
    try {
      return { parser: require(info.path), source: 'vendored' };
    } catch {}
  }
  return { parser: require('@laihoe/demoparser2'), source: 'npm' };
}

const { parser, source } = load();
module.exports = parser;
module.exports.source = source;
