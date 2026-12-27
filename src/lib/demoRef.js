// playdemo only accepts paths relative to game/csgo, so demos elsewhere get linked/copied in.
const fs = require('fs');
const path = require('path');

function demoRef(csgoDir, demoPath, tmpDir) {
  const rel = path.relative(csgoDir, demoPath);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) return rel.replace(/\\/g, '/').replace(/\.dem$/i, '');
  fs.mkdirSync(tmpDir, { recursive: true });
  const target = path.join(tmpDir, 'current.dem');
  fs.rmSync(target, { force: true });
  try {
    fs.linkSync(demoPath, target);
  } catch {
    fs.copyFileSync(demoPath, target);
  }
  return `${path.basename(tmpDir)}/current`;
}

module.exports = { demoRef };
