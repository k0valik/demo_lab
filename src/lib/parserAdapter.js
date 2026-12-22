// Thin first slice of the parser seam. Core demo extraction goes through this module instead of
// calling the raw NAPI parser directly; it keeps the platform binary loader in parser.js, normalizes
// the demo header and exposes the parser identity. Other lazy passes still use parser.js directly
// until they are migrated one at a time.
const fs = require('fs');
const path = require('path');
const defaultParser = require('./parser');

const BASE_COMMIT_PATH = path.join(__dirname, '..', '..', 'vendor', 'demoparser2', 'BASE_COMMIT');

// Which parser build ships (read without loading the binary): demos it rejected or warned about are
// tried again once the build changes.
function parserBuild() {
  try {
    return fs.readFileSync(BASE_COMMIT_PATH, 'utf8').trim();
  } catch {
    return '';
  }
}

// The raw header is a string map whose keys come from the parser. Keep those details here; the rest
// of DemoLab uses the small normalized shape below.
function normalizeHeader(raw) {
  const h = raw || {};
  return {
    map: h.map_name || null,
    server: h.server_name || null,
    patchVersion: h.patch_version != null && h.patch_version !== '' ? String(h.patch_version) : null,
    gameDirectory: h.game_directory || null,
    demoVersion: h.demo_version_name || null
  };
}

function createParserAdapter(parser = defaultParser, { build = parserBuild() } = {}) {
  if (!parser) throw new Error('parser is required');
  return {
    info() {
      return { source: parser.source || 'unknown', build: build || '' };
    },
    parseHeader(file) {
      return normalizeHeader(parser.parseHeader(file));
    },
    parseEvents(...args) {
      return parser.parseEvents(...args);
    },
    parseTicks(...args) {
      return parser.parseTicks(...args);
    },
    parsePlayerInfo(...args) {
      return parser.parsePlayerInfo(...args);
    }
  };
}

const adapter = createParserAdapter();

module.exports = {
  ...adapter,
  createParserAdapter,
  normalizeHeader,
  parserBuild
};
