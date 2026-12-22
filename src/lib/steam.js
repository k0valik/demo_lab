// Locates Steam, the CS2 install, demo folders and the logged-in Steam account.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const CS2_REL = path.join('steamapps', 'common', 'Counter-Strike Global Offensive');

// Minimal Valve KeyValues (VDF) text parser.
function parseVdf(text) {
  let i = 0;
  const skip = () => {
    while (i < text.length) {
      if (/\s/.test(text[i])) i++;
      else if (text[i] === '/' && text[i + 1] === '/') {
        while (i < text.length && text[i] !== '\n') i++;
      } else break;
    }
  };
  const str = () => {
    if (text[i] !== '"') {
      const m = /^[^\s{}"]+/.exec(text.slice(i));
      i += m[0].length;
      return m[0];
    }
    i++;
    let s = '';
    while (i < text.length && text[i] !== '"') {
      if (text[i] === '\\' && i + 1 < text.length) {
        s += text[i + 1];
        i += 2;
      } else s += text[i++];
    }
    i++;
    return s;
  };
  const obj = () => {
    const o = {};
    for (;;) {
      skip();
      if (i >= text.length || text[i] === '}') {
        i++;
        return o;
      }
      const k = str();
      skip();
      if (text[i] === '{') {
        i++;
        o[k] = obj();
      } else o[k] = str();
    }
  };
  return obj();
}

// Accepts either the CS2 install root (…/Counter-Strike Global Offensive) or its game/csgo folder.
function normalizeCs2Dir(dir) {
  if (!dir) return null;
  const p = path.resolve(String(dir));
  const direct = path.join(p, 'game', 'csgo');
  try {
    if (fs.statSync(direct).isDirectory()) return { cs2Dir: p, csgoDir: direct };
  } catch {}
  if (path.basename(p).toLowerCase() === 'csgo' && path.basename(path.dirname(p)).toLowerCase() === 'game') {
    try {
      if (fs.statSync(p).isDirectory()) return { cs2Dir: path.dirname(path.dirname(p)), csgoDir: p };
    } catch {}
  }
  return null;
}

function steamRoots(platform = process.platform, home = os.homedir(), env = process.env) {
  const candidates = [];
  const add = p => {
    if (!p) return;
    const resolved = path.resolve(p);
    if (!candidates.includes(resolved)) candidates.push(resolved);
  };
  if (platform === 'win32') {
    try {
      const out = execFileSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], {
        encoding: 'utf8',
        windowsHide: true
      });
      const m = /SteamPath\s+REG_SZ\s+(.+)/.exec(out);
      if (m) add(m[1].trim());
    } catch {}
    add('C:\\Program Files (x86)\\Steam');
  } else {
    if (env.DEMOLAB_STEAM_DIR) add(env.DEMOLAB_STEAM_DIR);
    if (platform === 'linux') {
      for (const rel of [
        '.steam/steam',
        '.steam/root',
        '.local/share/Steam',
        '.var/app/com.valvesoftware.Steam/.local/share/Steam',
        'snap/steam/common/.local/share/Steam',
        'snap/steam/current/.local/share/Steam'
      ])
        add(path.join(home, rel));
    }
  }
  return candidates.filter(p => {
    try {
      return fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  });
}

function findSteamPath(platform = process.platform, home = os.homedir(), env = process.env) {
  return steamRoots(platform, home, env)[0] || null;
}

function libraryFolders(steamPath) {
  const libs = new Set([steamPath]);
  try {
    const vdf = parseVdf(fs.readFileSync(path.join(steamPath, 'steamapps', 'libraryfolders.vdf'), 'utf8'));
    const root = vdf.libraryfolders || vdf.LibraryFolders || {};
    for (const v of Object.values(root)) {
      if (v && typeof v === 'object' && v.path) libs.add(path.normalize(v.path));
    }
  } catch {}
  return [...libs];
}

function findCs2Dir(steamPath) {
  if (!steamPath) return null;
  for (const lib of libraryFolders(steamPath)) {
    const found = normalizeCs2Dir(path.join(lib, CS2_REL));
    if (found) return found.cs2Dir;
  }
  return null;
}

function findSteamUser(steamPath) {
  try {
    const vdf = parseVdf(fs.readFileSync(path.join(steamPath, 'config', 'loginusers.vdf'), 'utf8'));
    const users = Object.entries(vdf.users || {}).map(([id, u]) => ({
      steamid: id,
      name: u.PersonaName,
      recent: u.MostRecent === '1',
      ts: +u.Timestamp || 0
    }));
    users.sort((a, b) => b.recent - a.recent || b.ts - a.ts);
    return users[0] || null;
  } catch {
    return null;
  }
}

function detect({ platform = process.platform, home = os.homedir(), env: envVars = process.env } = {}) {
  const roots = steamRoots(platform, home, envVars);
  let steamPath = roots.find(root => fs.existsSync(path.join(root, 'steamapps'))) || roots[0] || null;
  let cs2Dir = null;
  for (const root of roots) {
    const dir = findCs2Dir(root);
    if (dir) {
      steamPath = root;
      cs2Dir = dir;
      break;
    }
  }
  if (!cs2Dir && envVars.DEMOLAB_STEAM_DIR) {
    const custom = normalizeCs2Dir(envVars.DEMOLAB_STEAM_DIR);
    if (custom) cs2Dir = custom.cs2Dir;
  }
  return {
    steamPath,
    cs2Dir,
    csgoDir: cs2Dir ? path.join(cs2Dir, 'game', 'csgo') : null,
    steamUser: steamPath ? findSteamUser(steamPath) : null
  };
}

module.exports = { detect, parseVdf, findSteamPath, findCs2Dir, normalizeCs2Dir, libraryFolders, steamRoots };
