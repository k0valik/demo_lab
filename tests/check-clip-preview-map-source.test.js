const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const sourceCheck = require('../scripts/check-clip-preview-map-source');

const root = path.join(__dirname, '..');

function tempDir(t, prefix = 'demolab-map-source-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function crc32(buffer, seed = 0) {
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buffer.length; i++) {
    crc ^= buffer[i];
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function md5(buffer) {
  return crypto.createHash('md5').update(buffer).digest();
}

// Builds a tiny synthetic VPK v2 fixture (no Valve content) with a valid tree/data/MD5 layout.
function buildVpk(entries, { corruptCrc = false } = {}) {
  const groups = new Map(); // ext -> Map(dir -> [{ name, data, preload, crc }])
  for (const entry of entries) {
    const slash = entry.path.lastIndexOf('/');
    const dir = entry.path.slice(0, slash);
    const file = entry.path.slice(slash + 1);
    const dot = file.lastIndexOf('.');
    const name = file.slice(0, dot);
    const ext = file.slice(dot + 1);
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const preload = entry.preload || Buffer.alloc(0);
    const crc = crc32(data, crc32(preload)) >>> 0;
    if (!groups.has(ext)) groups.set(ext, new Map());
    const byDir = groups.get(ext);
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push({ name, data, preload, crc });
  }
  const treeParts = [];
  const dataParts = [];
  let dataOffset = 0;
  let first = true;
  for (const [ext, byDir] of groups) {
    treeParts.push(Buffer.from(`${ext}\0`));
    for (const [dir, list] of byDir) {
      treeParts.push(Buffer.from(`${dir}\0`));
      for (const item of list) {
        treeParts.push(Buffer.from(`${item.name}\0`));
        const record = Buffer.alloc(18);
        record.writeUInt32LE(corruptCrc && first ? item.crc ^ 1 : item.crc, 0);
        record.writeUInt16LE(item.preload.length, 4);
        record.writeUInt16LE(0x7fff, 6);
        record.writeUInt32LE(dataOffset, 8);
        record.writeUInt32LE(item.data.length, 12);
        record.writeUInt16LE(0xffff, 16);
        treeParts.push(record, item.preload);
        dataParts.push(item.data);
        dataOffset += item.data.length;
        first = false;
      }
      treeParts.push(Buffer.from([0]));
    }
    treeParts.push(Buffer.from([0]));
  }
  treeParts.push(Buffer.from([0]));
  const tree = Buffer.concat(treeParts);
  const fileData = Buffer.concat(dataParts);
  const archiveMd5 = Buffer.alloc(0);
  const otherMd5 = Buffer.concat([md5(tree), md5(archiveMd5), Buffer.alloc(16)]);
  const header = Buffer.alloc(28);
  header.writeUInt32LE(0x55aa1234, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(tree.length, 8);
  header.writeUInt32LE(fileData.length, 12);
  header.writeUInt32LE(archiveMd5.length, 16);
  header.writeUInt32LE(otherMd5.length, 20);
  header.writeUInt32LE(0, 24);
  return Buffer.concat([header, tree, fileData, archiveMd5, otherMd5]);
}

function writeVpk(t, buffer, map = 'de_test') {
  const dir = tempDir(t);
  const csgo = path.join(dir, 'csgo');
  const maps = path.join(csgo, 'maps');
  fs.mkdirSync(maps, { recursive: true });
  const vpk = path.join(maps, `${map}.vpk`);
  fs.writeFileSync(vpk, buffer);
  return { dir, csgo, vpk };
}

function validEntries(map = 'de_test') {
  return [
    { path: `maps/${map}/world.vwrld_c`, data: Buffer.from('synthetic-world') },
    {
      path: `maps/${map}/worldnodes/n0.vwnod_c`,
      data: Buffer.from('synthetic-node-data'),
      preload: Buffer.from('pre')
    }
  ];
}

test('source checker validates synthetic map VPK header, MD5, CRC, preload and world entries', t => {
  const buffer = buildVpk(validEntries());
  const { csgo, vpk } = writeVpk(t, buffer);
  const result = sourceCheck.checkVpkFile(vpk, { map: 'de_test', crc: true });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.status, 'ok');
  assert.equal(result.version, 2);
  assert.equal(result.entries.total, 2);
  assert.equal(result.entries.local, 2);
  assert.equal(result.entries.external, 0);
  assert.equal(result.hashes.treeMd5Ok, true);
  assert.equal(result.hashes.archiveMd5Ok, true);
  assert.equal(result.crc.checked, 2);
  assert.equal(result.crc.skipped, false);
  assert.deepEqual(result.crc.mismatches, []);
  assert.equal(result.world.vwrld, true);
  assert.equal(result.world.vwnod.length, 1);
  assert.equal(result.world.ok, true);
  assert.equal(result.pak01Dir.path, path.join(csgo, 'pak01_dir.vpk'));
  assert.equal(result.pak01Dir.exists, false);
  assert.ok(result.warnings.some(warning => /pak01_dir\.vpk missing/.test(warning)));
  assert.equal(result.sections.trailingBytes, 0);

  fs.writeFileSync(path.join(csgo, 'pak01_dir.vpk'), 'stub');
  const withPak = sourceCheck.checkVpkFile(vpk, { map: 'de_test', crc: false });
  assert.equal(withPak.ok, true);
  assert.equal(withPak.crc.skipped, true);
  assert.equal(withPak.pak01Dir.exists, true);
  assert.deepEqual(withPak.warnings, []);

  const cli = spawnSync(
    process.execPath,
    [path.join(root, 'scripts', 'check-clip-preview-map-source.js'), '--vpk', vpk, '--json'],
    { encoding: 'utf8' }
  );
  assert.equal(cli.status, 0, cli.stderr);
  const parsed = JSON.parse(cli.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.map, 'de_test');
  assert.equal(parsed.crc.checked, 2);
});

test('source checker reports corrupt CRCs, MD5s, truncation, missing world files and missing VPKs', t => {
  const corruptCrc = writeVpk(t, buildVpk(validEntries(), { corruptCrc: true }));
  const crcResult = sourceCheck.checkVpkFile(corruptCrc.vpk, { map: 'de_test', crc: true });
  assert.equal(crcResult.ok, false);
  assert.equal(crcResult.code, 'crc_mismatch');
  assert.equal(crcResult.crc.mismatches.length, 1);
  assert.match(crcResult.crc.mismatches[0].path, /world\.vwrld_c$/);
  const crcCli = spawnSync(
    process.execPath,
    [path.join(root, 'scripts', 'check-clip-preview-map-source.js'), '--vpk', corruptCrc.vpk, '--json'],
    { encoding: 'utf8' }
  );
  assert.equal(crcCli.status, 1);
  assert.equal(JSON.parse(crcCli.stdout).code, 'crc_mismatch');
  const noCrcCli = spawnSync(
    process.execPath,
    [path.join(root, 'scripts', 'check-clip-preview-map-source.js'), '--vpk', corruptCrc.vpk, '--json', '--no-crc'],
    { encoding: 'utf8' }
  );
  assert.equal(noCrcCli.status, 0);
  assert.equal(JSON.parse(noCrcCli.stdout).crc.skipped, true);

  const noWorld = writeVpk(t, buildVpk([{ path: 'maps/de_test/other.dat', data: Buffer.from('x') }]));
  const noWorldResult = sourceCheck.checkVpkFile(noWorld.vpk, { map: 'de_test', crc: true });
  assert.equal(noWorldResult.ok, false);
  assert.equal(noWorldResult.code, 'invalid_vpk');
  assert.equal(noWorldResult.world.ok, false);
  assert.ok(noWorldResult.errors.some(error => /missing world resources/.test(error)));

  const truncated = writeVpk(t, buildVpk(validEntries()).subarray(0, 40));
  const truncatedResult = sourceCheck.checkVpkFile(truncated.vpk, { map: 'de_test', crc: true });
  assert.equal(truncatedResult.ok, false);
  assert.equal(truncatedResult.status, 'incomplete');
  assert.equal(truncatedResult.code, 'truncated');

  // Corrupt the stored tree MD5 in the other-MD5 section without changing sizes.
  const badHashBuffer = buildVpk(validEntries());
  const treeLength = badHashBuffer.readUInt32LE(8);
  const fileDataLength = badHashBuffer.readUInt32LE(12);
  badHashBuffer[28 + treeLength + fileDataLength] ^= 0xff;
  const badHash = writeVpk(t, badHashBuffer);
  const badHashResult = sourceCheck.checkVpkFile(badHash.vpk, { map: 'de_test', crc: false });
  assert.equal(badHashResult.ok, false);
  assert.equal(badHashResult.hashes.treeMd5Ok, false);
  assert.ok(badHashResult.errors.some(error => /tree MD5 mismatch/.test(error)));

  const missing = sourceCheck.checkVpkFile(path.join(tempDir(t), 'maps', 'de_test.vpk'), { map: 'de_test' });
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 'missing');
  assert.equal(missing.code, 'vpk_missing');
});

test('source checker CLI rejects bad arguments and only uses local read-only modules', () => {
  const script = path.join(root, 'scripts', 'check-clip-preview-map-source.js');
  const bad = spawnSync(process.execPath, [script, '--csgo-dir', os.tmpdir(), '--map', '../bad'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Invalid map name/);
  const help = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage:/);

  const source = fs.readFileSync(script, 'utf8');
  for (const match of source.matchAll(/require\(['"]([^'"]+)['"]\)/g)) {
    assert.ok(['fs', 'path', 'crypto', 'zlib'].includes(match[1]), `unexpected require ${match[1]}`);
  }
  assert.doesNotMatch(source, /child_process|spawn\s*\(|exec\s*\(|fetch\s*\(|https?:\/\/|writeFile|mkdir|unlink|rename/i);
  assert.equal(typeof sourceCheck.parseTree, 'function');
  assert.equal(typeof sourceCheck.parseArgs, 'function');
  assert.equal(typeof sourceCheck.USAGE, 'string');
});
