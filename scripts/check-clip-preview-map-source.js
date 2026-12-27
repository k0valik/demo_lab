#!/usr/bin/env node
// Read-only local prerequisite/integrity check for a CS2 map VPK used by the clip-preview map
// export workflow (see fork_docs/clip-preview-map-export.md). Validates the VPK header/tree,
// section sizes, tree/archive MD5s, local entry CRCs and the presence of the world resources;
// optionally reports whether the sibling pak01_dir.vpk (materials/textures) is present.
// Never downloads, writes, converts assets, launches CS2/HLAE or requires Source2Viewer/VRF.
//
// Usage:
//   node scripts/check-clip-preview-map-source.js --csgo-dir <csgoDir> --map de_dust2 [--json]
//   node scripts/check-clip-preview-map-source.js --vpk <path>/maps/de_dust2.vpk [--map de_dust2] [--json]
//   Add --no-crc to skip reading every entry (fast header/tree/MD5/world check only).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const USAGE =
  'Usage: node scripts/check-clip-preview-map-source.js (--csgo-dir <dir> --map <map> | --vpk <file.vpk>) [--json] [--no-crc]\n' +
  'Read-only: validates VPK header/tree/MD5/entry CRCs and world resource entries; no downloads/conversion/game launch.';
const VPK_SIGNATURE = 0x55aa1234;
const ARCHIVE_INDEX_LOCAL = 0x7fff;
const MAP_NAME_PATTERN = /^[a-z0-9_-]+$/;

function parseArgs(argv) {
  const out = { vpk: null, csgoDir: null, map: null, json: false, crc: true, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') out.help = true;
    else if (arg === '--json') out.json = true;
    else if (arg === '--no-crc') out.crc = false;
    else if (arg === '--vpk' || arg === '--csgo-dir' || arg === '--map') {
      const value = argv[++i];
      if (value === undefined) throw new Error(`Missing value for ${arg}`);
      if (arg === '--vpk') out.vpk = value;
      else if (arg === '--csgo-dir') out.csgoDir = value;
      else out.map = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return out;
}

function md5(buffer) {
  return crypto.createHash('md5').update(buffer).digest();
}

let crcTable = null;
function fallbackCrc32(buffer, seed = 0) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
  }
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buffer.length; i++) crc = crcTable[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function crc32Update(seed, buffer) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buffer, seed) >>> 0;
  return fallbackCrc32(buffer, seed);
}

function parseTree(tree) {
  let position = 0;
  const readString = () => {
    const end = tree.indexOf(0, position);
    if (end < 0) throw new Error('unterminated VPK tree string');
    const value = tree.toString('utf8', position, end);
    position = end + 1;
    return value;
  };
  const entries = [];
  const extensions = [];
  let extension = readString();
  while (extension !== '') {
    extensions.push(extension);
    let dir = readString();
    while (dir !== '') {
      let name = readString();
      while (name !== '') {
        if (position + 18 > tree.length) throw new Error('truncated VPK tree entry');
        const crc = tree.readUInt32LE(position);
        const preloadLength = tree.readUInt16LE(position + 4);
        const archiveIndex = tree.readUInt16LE(position + 6);
        const entryOffset = tree.readUInt32LE(position + 8);
        const entryLength = tree.readUInt32LE(position + 12);
        const terminator = tree.readUInt16LE(position + 16);
        position += 18;
        if (terminator !== 0xffff) throw new Error(`invalid VPK tree entry terminator ${terminator}`);
        if (position + preloadLength > tree.length) throw new Error('truncated VPK tree preload data');
        const preload = tree.subarray(position, position + preloadLength);
        position += preloadLength;
        const normalizedDir = dir.replace(/\\/g, '/');
        const filePath = `${normalizedDir ? `${normalizedDir}/` : ''}${name}.${extension}`;
        entries.push({
          path: filePath,
          crc,
          preload,
          archiveIndex,
          offset: entryOffset,
          length: entryLength
        });
        name = readString();
      }
      dir = readString();
    }
    extension = readString();
  }
  return { entries, extensions, consumed: position };
}

function statSections(filePath) {
  const stat = fs.statSync(filePath);
  const header = Buffer.alloc(28);
  const fd = fs.openSync(filePath, 'r');
  try {
    fs.readSync(fd, header, 0, Math.min(28, stat.size), 0);
  } finally {
    fs.closeSync(fd);
  }
  if (stat.size < 12) throw Object.assign(new Error('file shorter than VPK header'), { code: 'truncated_header' });
  const signature = header.readUInt32LE(0);
  if (signature !== VPK_SIGNATURE) {
    throw Object.assign(new Error(`bad VPK signature 0x${signature.toString(16)}`), { code: 'invalid_signature' });
  }
  const version = header.readUInt32LE(4);
  let headerLength;
  let treeLength;
  let fileDataLength;
  let archiveMd5Length = 0;
  let otherMd5Length = 0;
  let signatureLength = 0;
  if (version === 1) {
    headerLength = 12;
    treeLength = header.readUInt32LE(8);
    fileDataLength = stat.size - headerLength - treeLength;
  } else if (version === 2) {
    if (stat.size < 28) throw Object.assign(new Error('VPK v2 file shorter than 28-byte header'), { code: 'truncated_header' });
    headerLength = 28;
    treeLength = header.readUInt32LE(8);
    fileDataLength = header.readUInt32LE(12);
    archiveMd5Length = header.readUInt32LE(16);
    otherMd5Length = header.readUInt32LE(20);
    signatureLength = header.readUInt32LE(24);
  } else {
    throw Object.assign(new Error(`unsupported VPK version ${version}`), { code: 'unsupported_version' });
  }
  return {
    version,
    headerLength,
    treeLength,
    fileDataLength,
    archiveMd5Length,
    otherMd5Length,
    signatureLength,
    actualBytes: stat.size,
    expectedBytes: headerLength + treeLength + fileDataLength + archiveMd5Length + otherMd5Length + signatureLength
  };
}

function checkVpkFile(filePath, { map = null, crc = true } = {}) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch (error) {
    return {
      ok: false,
      status: 'missing',
      code: 'vpk_missing',
      vpk: filePath,
      map,
      message: `VPK not found: ${error.message}`
    };
  }
  if (!stat.isFile()) {
    return { ok: false, status: 'missing', code: 'vpk_not_file', vpk: filePath, map, message: 'VPK path is not a file.' };
  }
  const warnings = [];
  let sections;
  try {
    sections = statSections(filePath);
  } catch (error) {
    return {
      ok: false,
      status: 'invalid',
      code: error.code || 'invalid_header',
      vpk: filePath,
      map,
      message: error.message
    };
  }
  const {
    version,
    headerLength,
    treeLength,
    fileDataLength,
    archiveMd5Length,
    otherMd5Length,
    signatureLength,
    actualBytes,
    expectedBytes
  } = sections;
  if (actualBytes < headerLength + treeLength) {
    return {
      ok: false,
      status: 'incomplete',
      code: 'truncated',
      vpk: filePath,
      map,
      bytes: actualBytes,
      message: `VPK is truncated before the end of the directory tree (${actualBytes} bytes).`
    };
  }
  if (actualBytes < expectedBytes) {
    return {
      ok: false,
      status: 'incomplete',
      code: 'truncated',
      vpk: filePath,
      map,
      bytes: actualBytes,
      sections: { ...sections, trailingBytes: actualBytes - expectedBytes },
      message: `VPK is truncated (${actualBytes} bytes, expected at least ${expectedBytes}).`
    };
  }
  let tree;
  let archiveMd5Section = Buffer.alloc(0);
  let otherMd5Section = Buffer.alloc(0);
  const fd = fs.openSync(filePath, 'r');
  try {
    tree = Buffer.alloc(treeLength);
    fs.readSync(fd, tree, 0, treeLength, headerLength);
    if (version === 2) {
      if (archiveMd5Length > 0) {
        archiveMd5Section = Buffer.alloc(archiveMd5Length);
        fs.readSync(fd, archiveMd5Section, 0, archiveMd5Length, headerLength + treeLength + fileDataLength);
      }
      if (otherMd5Length > 0) {
        otherMd5Section = Buffer.alloc(otherMd5Length);
        fs.readSync(fd, otherMd5Section, 0, otherMd5Length, headerLength + treeLength + fileDataLength + archiveMd5Length);
      }
    }
    let parsed;
    try {
      parsed = parseTree(tree);
    } catch (error) {
      return {
        ok: false,
        status: 'invalid',
        code: 'invalid_tree',
        vpk: filePath,
        map,
        message: error.message
      };
    }
    const dataStart = headerLength + treeLength;
    const fileDataEnd = dataStart + fileDataLength;
    const structureErrors = [];
    for (const entry of parsed.entries) {
      if (entry.archiveIndex === ARCHIVE_INDEX_LOCAL) {
        if (entry.offset + entry.length > fileDataLength || dataStart + entry.offset + entry.length > fileDataEnd) {
          structureErrors.push(`entry outside data section: ${entry.path}`);
        }
      }
    }
    const hashes = { treeMd5Ok: null, archiveMd5Ok: null };
    if (version === 2 && otherMd5Length >= 32) {
      hashes.treeMd5Ok = Buffer.compare(md5(tree), otherMd5Section.subarray(0, 16)) === 0;
      hashes.archiveMd5Ok = Buffer.compare(md5(archiveMd5Section), otherMd5Section.subarray(16, 32)) === 0;
      if (!hashes.treeMd5Ok) structureErrors.push('directory tree MD5 mismatch');
      if (!hashes.archiveMd5Ok) structureErrors.push('archive MD5 section hash mismatch');
    } else if (version === 2) {
      warnings.push('other MD5 section missing/short; tree/archive checksums not verified');
    }
    let crcChecked = 0;
    let crcSkipped = !crc;
    const crcMismatches = [];
    const missingArchiveParts = [];
    const partCache = new Map();
    if (!crc && parsed.entries.some(entry => entry.archiveIndex === ARCHIVE_INDEX_LOCAL)) crcSkipped = true;
    if (crc) {
      const prefix = filePath.endsWith('_dir.vpk') ? filePath.slice(0, -'_dir.vpk'.length) : null;
      for (const entry of parsed.entries) {
        if (entry.archiveIndex === ARCHIVE_INDEX_LOCAL) {
          if (entry.offset + entry.length > fileDataLength) continue;
          const data = Buffer.allocUnsafe(entry.length);
          if (entry.length > 0) fs.readSync(fd, data, 0, entry.length, dataStart + entry.offset);
          let expected = crc32Update(0, entry.preload);
          expected = entry.length > 0 ? crc32Update(expected, data) : expected;
          crcChecked++;
          if ((expected >>> 0) !== entry.crc) {
            if (crcMismatches.length < 20) crcMismatches.push({ path: entry.path, expected: entry.crc, actual: expected >>> 0 });
          }
          continue;
        }
        if (!prefix) {
          missingArchiveParts.push(`archive ${entry.archiveIndex} referenced but path is not a *_dir.vpk`);
          continue;
        }
        const partPath = `${prefix}_${String(entry.archiveIndex).padStart(3, '0')}.vpk`;
        if (!partCache.has(partPath)) partCache.set(partPath, fs.existsSync(partPath));
        if (!partCache.get(partPath) && !missingArchiveParts.includes(partPath)) missingArchiveParts.push(partPath);
      }
    }
    if (crcMismatches.length > 0) {
      structureErrors.push(`${crcMismatches.length}${crcMismatches.length >= 20 ? '+' : ''} entry CRC mismatch(es)`);
    }
    if (missingArchiveParts.length > 0) structureErrors.push(`missing archive part(s): ${missingArchiveParts.join(', ')}`);
    const world = { vwrld: false, vwnod: [], entries: [] };
    let worldOk = true;
    if (map) {
      const prefix = `maps/${map}/`;
      for (const entry of parsed.entries) {
        if (!entry.path.startsWith(prefix)) continue;
        if (entry.path === `${prefix}world.vwrld_c`) world.vwrld = true;
        if (entry.path.endsWith('.vwnod_c')) world.vwnod.push(entry.path);
      }
      worldOk = world.vwrld && world.vwnod.length > 0;
      if (!worldOk) structureErrors.push(`missing world resources for ${map} (world.vwrld_c / worldnodes/*.vwnod_c)`);
    }
    let csgoDir = null;
    let pak01Dir = null;
    if (map) {
      // CS2 layout: <csgoDir>/maps/<map>.vpk and <csgoDir>/pak01_dir.vpk.
      const candidate = path.resolve(path.dirname(path.dirname(filePath)));
      csgoDir = candidate;
      const pakPath = path.join(candidate, 'pak01_dir.vpk');
      const pakExists = fs.existsSync(pakPath);
      pak01Dir = { path: pakPath, exists: pakExists };
      if (!pakExists) {
        warnings.push('pak01_dir.vpk missing: map geometry can export, but material/texture export needs the standard CS2 install');
      }
    }
    const ok = structureErrors.length === 0;
    return {
      ok,
      status: ok ? 'ok' : 'invalid',
      code: ok ? null : crcMismatches.length > 0 ? 'crc_mismatch' : 'invalid_vpk',
      vpk: filePath,
      map,
      version,
      bytes: actualBytes,
      sections: {
        treeBytes: treeLength,
        fileDataBytes: fileDataLength,
        archiveMd5Bytes: archiveMd5Length,
        otherMd5Bytes: otherMd5Length,
        signatureBytes: signatureLength,
        expectedBytes,
        trailingBytes: actualBytes - expectedBytes
      },
      entries: {
        total: parsed.entries.length,
        local: parsed.entries.filter(entry => entry.archiveIndex === ARCHIVE_INDEX_LOCAL).length,
        external: parsed.entries.filter(entry => entry.archiveIndex !== ARCHIVE_INDEX_LOCAL).length,
        extensions: parsed.extensions.length
      },
      hashes,
      crc: {
        checked: crcChecked,
        skipped: crcSkipped || parsed.entries.every(entry => entry.archiveIndex !== ARCHIVE_INDEX_LOCAL),
        mismatches: crcMismatches
      },
      world: { ...world, ok: map ? worldOk : null },
      csgoDir,
      pak01Dir,
      warnings,
      errors: structureErrors,
      message: ok ? 'Map VPK is structurally valid and world resources are present.' : structureErrors.join('; ')
    };
  } finally {
    fs.closeSync(fd);
  }
}

function resolveOptions(args) {
  if (!args.map && !args.vpk) throw new Error('Missing --map/--csgo-dir (or --vpk).');
  let vpkPath = args.vpk;
  let mapName = args.map;
  if (!vpkPath) {
    if (!args.csgoDir) throw new Error('Missing --csgo-dir when --vpk is not provided.');
    if (!mapName) throw new Error('Missing --map <name>.');
    vpkPath = path.join(args.csgoDir, 'maps', `${mapName}.vpk`);
  }
  if (!mapName) {
    const base = path.basename(vpkPath);
    mapName = base.endsWith('.vpk') ? base.slice(0, -4) : base;
  }
  mapName = String(mapName).trim().toLowerCase();
  if (!MAP_NAME_PATTERN.test(mapName)) throw new Error(`Invalid map name "${mapName}".`);
  return { vpkPath, mapName, crc: args.crc };
}

function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(error.message);
    console.error(USAGE);
    return 2;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  let options;
  try {
    options = resolveOptions(args);
  } catch (error) {
    console.error(error.message);
    console.error(USAGE);
    return 2;
  }
  const result = checkVpkFile(options.vpkPath, { map: options.mapName, crc: options.crc });
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.ok) {
    const crcText = result.crc.skipped
      ? 'CRC skipped'
      : `CRC ${result.crc.checked - result.crc.mismatches.length}/${result.crc.checked} OK`;
    console.log(
      `OK ${path.basename(result.vpk)}: ${result.entries.total} entries ` +
        `(${result.entries.local} local, ${result.entries.external} external), ` +
        `world.vwrld_c + ${result.world.vwnod.length} vwnod_c, tree/archive MD5 OK, ${crcText}, ` +
        `${result.bytes} bytes (expected ${result.sections.expectedBytes}, trailing ${result.sections.trailingBytes})`
    );
    for (const warning of result.warnings) console.warn(`WARN ${warning}`);
  } else {
    console.error(`${result.status.toUpperCase()} ${path.basename(result.vpk)} (${result.code}): ${result.message}`);
    if (result.status === 'missing') console.error('Export locally from installed CS2 per fork_docs/clip-preview-map-export.md.');
    for (const warning of result.warnings || []) console.warn(`WARN ${warning}`);
  }
  return result.ok ? 0 : 1;
}

if (require.main === module) process.exit(main());

module.exports = { main, parseArgs, parseTree, checkVpkFile, USAGE };
