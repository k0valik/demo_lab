const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const steam = require('../src/lib/steam');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demolab-steam-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fixtureSteam(root, { cs2 = true, library = null } = {}) {
  fs.mkdirSync(path.join(root, 'steamapps'), { recursive: true });
  fs.mkdirSync(path.join(root, 'config'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'config', 'loginusers.vdf'),
    `"users"\n{\n  "76561198000000000"\n  {\n    "PersonaName" "Tester"\n    "MostRecent" "1"\n    "Timestamp" "100"\n  }\n}\n`
  );
  if (cs2) {
    const cs2Root = path.join(root, 'steamapps', 'common', 'Counter-Strike Global Offensive');
    fs.mkdirSync(path.join(cs2Root, 'game', 'csgo'), { recursive: true });
    fs.writeFileSync(path.join(cs2Root, 'game', 'csgo', 'steam.inf'), 'ClientVersion=1\n');
  }
  if (library) {
    fs.writeFileSync(
      path.join(root, 'steamapps', 'libraryfolders.vdf'),
      `"libraryfolders"\n{\n  "0"\n  {\n    "path" "${library.replace(/\\/g, '\\\\')}"\n  }\n}\n`
    );
  }
}

test('normalizes a CS2 install root or its game/csgo folder', t => {
  const root = tempDir(t);
  const cs2 = path.join(root, 'steamapps', 'common', 'Counter-Strike Global Offensive');
  fs.mkdirSync(path.join(cs2, 'game', 'csgo'), { recursive: true });
  assert.deepEqual(steam.normalizeCs2Dir(cs2), { cs2Dir: cs2, csgoDir: path.join(cs2, 'game', 'csgo') });
  assert.deepEqual(steam.normalizeCs2Dir(path.join(cs2, 'game', 'csgo')), {
    cs2Dir: cs2,
    csgoDir: path.join(cs2, 'game', 'csgo')
  });
  assert.equal(steam.normalizeCs2Dir(path.join(root, 'missing')), null);
});

test('Linux detection checks native, Flatpak and Snap Steam roots without a hardcoded home', t => {
  const home = tempDir(t);
  const snap = path.join(home, 'snap', 'steam', 'common', '.local', 'share', 'Steam');
  fixtureSteam(snap);
  const env = steam.detect({ platform: 'linux', home, env: {} });
  assert.equal(env.steamPath, snap);
  assert.equal(env.cs2Dir, path.join(snap, 'steamapps', 'common', 'Counter-Strike Global Offensive'));
  assert.equal(env.csgoDir, path.join(env.cs2Dir, 'game', 'csgo'));
  assert.equal(env.steamUser.steamid, '76561198000000000');
  assert.equal(env.steamUser.name, 'Tester');
});

test('Linux detection follows libraryfolders.vdf to another drive/folder', t => {
  const home = tempDir(t);
  const native = path.join(home, '.local', 'share', 'Steam');
  const library = path.join(home, 'games', 'SteamLibrary');
  fixtureSteam(native, { cs2: false, library });
  fixtureSteam(library);
  const env = steam.detect({ platform: 'linux', home, env: {} });
  assert.equal(env.steamPath, native);
  assert.equal(env.cs2Dir, path.join(library, 'steamapps', 'common', 'Counter-Strike Global Offensive'));
});

test('DEMOLAB_STEAM_DIR overrides the candidate roots and can point at game/csgo', t => {
  const home = tempDir(t);
  const custom = path.join(home, 'custom-steam');
  fixtureSteam(custom);
  const env = steam.detect({ platform: 'linux', home, env: { DEMOLAB_STEAM_DIR: custom } });
  assert.equal(env.steamPath, custom);
  assert.equal(env.cs2Dir, path.join(custom, 'steamapps', 'common', 'Counter-Strike Global Offensive'));
  const csgo = path.join(env.cs2Dir, 'game', 'csgo');
  const direct = steam.detect({ platform: 'linux', home: tempDir(t), env: { DEMOLAB_STEAM_DIR: csgo } });
  assert.equal(direct.cs2Dir, env.cs2Dir);
  assert.equal(direct.csgoDir, csgo);
});
