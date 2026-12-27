const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { createRuntimeDependencyStore } = require('../src/lib/runtimeDependencyStore');
const {
  DEFAULT_LIMITS,
  INSTALL_MARKER,
  validateDownloadTarget,
  extractZipArchive,
  extractTarGzArchive,
  createRuntimeDependencyDownloader,
  crc32
} = require('../src/lib/runtimeDependencyDownload');

const tempDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

function makeZip(entries, { comment = '' } = {}) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data || '');
    const method = entry.method ?? 0;
    const compressed = method === 8 ? zlib.deflateRawSync(data) : data;
    const crc = entry.crc ?? crc32(data);
    const flags = entry.flags ?? 0;
    const externalAttrs = entry.externalAttrs ?? 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, name, compressed);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(compressed.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(externalAttrs, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, name);
    offset += 30 + name.length + compressed.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(Buffer.byteLength(comment), 20);
  return Buffer.concat([...chunks, cdBuf, end, Buffer.from(comment)]);
}

function tarHeader({ name, size, type = '0', mode = 0o644 }) {
  const header = Buffer.alloc(512);
  header.write(name, 0, Math.min(100, Buffer.byteLength(name)), 'utf8');
  header.write(`${mode.toString(8).padStart(7, '0')}\0`, 100, 8, 'latin1');
  header.write('0000000\0', 108, 8, 'latin1');
  header.write('0000000\0', 116, 8, 'latin1');
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 12, 'latin1');
  header.write('00000000000\0', 136, 12, 'latin1');
  header.fill(0x20, 148, 156);
  header.write(type, 156, 1, 'latin1');
  header.write('ustar\0', 257, 6, 'latin1');
  header.write('00', 263, 2, 'latin1');
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += header[i];
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'latin1');
  return header;
}

function makeTarGz(entries) {
  const chunks = [];
  for (const entry of entries) {
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data || '');
    const name = entry.name;
    if (entry.type === '5') {
      chunks.push(tarHeader({ name, size: 0, type: '5', mode: 0o755 }));
      continue;
    }
    chunks.push(tarHeader({ name, size: data.length, type: entry.type || '0', mode: entry.mode || 0o644 }));
    if (data.length) chunks.push(data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad) chunks.push(Buffer.alloc(pad));
  }
  chunks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(chunks));
}

function fixtureEffective(payload, overrides = {}) {
  const { download: downloadOverrides, ...rest } = overrides;
  const download = {
    url: 'https://github.com/pnxenopoulos/awpy-data/releases/download/2000955/geometry.zip',
    size: payload.length,
    sha256: sha256(payload),
    archive: 'zip',
    files: ['de_dust2.mesh'],
    ...(downloadOverrides || {})
  };
  return {
    id: 'geometry',
    title: 'Map collision geometry',
    delivery: 'download',
    executor: 'builtin-download',
    origin: 'awpy-data',
    tag: '2000955',
    repository: 'pnxenopoulos/awpy-data',
    version: '2000955',
    source: 'https://github.com/pnxenopoulos/awpy-data/releases/tag/2000955',
    license: 'MIT',
    managedDir: 'geometry',
    supported: true,
    download,
    ...rest
  };
}

function response(body, { status = 200, headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => headers[String(name).toLowerCase()] ?? null },
    arrayBuffer: async () => (Buffer.isBuffer(body) ? body : Buffer.from(body))
  };
}

function makeDownloader({ userData, payload, fetchImpl, limits } = {}) {
  const dir = userData || tempDir('demolab-dep-download-');
  const store = createRuntimeDependencyStore({ userData: dir });
  const calls = [];
  const transport =
    fetchImpl === undefined
      ? async (url, init) => {
          calls.push({ url, init });
          return response(payload);
        }
      : async (url, init) => {
          calls.push({ url, init });
          return fetchImpl(url, init);
        };
  const downloader = createRuntimeDependencyDownloader({
    store,
    fetchImpl: fetchImpl === null ? null : transport,
    limits,
    clock: () => 1700000000000
  });
  return { dir, store, downloader, calls, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('verified download installs a safe zip atomically with a provenance marker and cleans staging', async () => {
  const payload = makeZip([
    { name: 'de_dust2.mesh', data: 'mesh-dust2', method: 8 },
    { name: 'de_mirage.mesh', data: 'mesh-mirage' },
    { name: 'nested/', data: '' },
    { name: 'nested/info.txt', data: 'hello' }
  ]);
  const h = makeDownloader({ payload });
  try {
    const effective = fixtureEffective(payload);
    const progress = [];
    const logs = [];
    const result = await h.downloader.downloadAndInstall(effective, {
      manifestRelease: '1.0.1',
      onProgress: p => progress.push(p),
      onLog: msg => logs.push(msg)
    });
    assert.equal(result.ok, true);
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].init.redirect, 'manual');
    assert.equal(h.calls[0].init.headers['User-Agent'], 'cs2-demolab');
    const finalDir = path.join(h.dir, 'geometry');
    assert.equal(result.managed.path, finalDir);
    assert.equal(fs.readFileSync(path.join(finalDir, 'de_dust2.mesh'), 'utf8'), 'mesh-dust2');
    assert.equal(fs.readFileSync(path.join(finalDir, 'nested', 'info.txt'), 'utf8'), 'hello');
    assert.equal(fs.existsSync(path.join(finalDir, INSTALL_MARKER)), true);
    const marker = JSON.parse(fs.readFileSync(path.join(finalDir, INSTALL_MARKER), 'utf8'));
    assert.equal(marker.id, 'geometry');
    assert.equal(marker.version, '2000955');
    assert.equal(marker.sha256, sha256(payload));
    assert.equal(marker.size, payload.length);
    assert.equal(marker.manifestRelease, '1.0.1');
    assert.equal(marker.installedAt, 1700000000000);
    assert.equal(h.store.record('geometry'), null, 'manager owns install records');
    assert.equal(fs.existsSync(h.store.tempRoot) ? fs.readdirSync(h.store.tempRoot).length : 0, 0, 'temp staging cleaned');
    assert.ok(progress.some(p => p.phase === 'downloading' && p.progress > 0));
    assert.ok(progress.some(p => p.phase === 'verifying'));
    assert.ok(progress.some(p => p.phase === 'extracting'));
    assert.ok(progress.some(p => p.phase === 'installing' && p.progress === 1));
    assert.ok(logs.some(line => /downloading Map collision geometry/.test(line)));
    assert.ok(logs.some(line => /verified Map collision geometry/.test(line)));

    // A second install replaces the previous folder only after everything succeeded.
    fs.writeFileSync(path.join(finalDir, 'stale.txt'), 'old');
    const changed = makeZip([{ name: 'de_dust2.mesh', data: 'mesh-v2' }]);
    const h2 = makeDownloader({ userData: h.dir, payload: changed });
    const again = await h2.downloader.downloadAndInstall(fixtureEffective(changed));
    assert.equal(again.ok, true);
    assert.equal(fs.readFileSync(path.join(finalDir, 'de_dust2.mesh'), 'utf8'), 'mesh-v2');
    assert.equal(fs.existsSync(path.join(finalDir, 'stale.txt')), false);
  } finally {
    h.cleanup();
  }
});

test('download verification rejects checksum, size and transport mismatches without touching the existing install', async () => {
  const goodPayload = makeZip([{ name: 'de_dust2.mesh', data: 'mesh' }]);
  const h = makeDownloader({ payload: goodPayload });
  try {
    const existing = path.join(h.dir, 'geometry');
    fs.mkdirSync(existing, { recursive: true });
    fs.writeFileSync(path.join(existing, 'de_dust2.mesh'), 'existing-local-cache');
    const badSha = fixtureEffective(goodPayload, { download: { sha256: 'a'.repeat(64) } });
    await assert.rejects(h.downloader.downloadAndInstall(badSha), error => {
      assert.equal(error.code, 'DOWNLOAD_CHECKSUM_MISMATCH');
      assert.match(error.message, /checksum mismatch/i);
      return true;
    });
    assert.equal(fs.readFileSync(path.join(existing, 'de_dust2.mesh'), 'utf8'), 'existing-local-cache');

    const badSize = fixtureEffective(goodPayload, { download: { size: goodPayload.length + 1 } });
    await assert.rejects(h.downloader.downloadAndInstall(badSize), error => {
      assert.equal(error.code, 'DOWNLOAD_SIZE_MISMATCH');
      return true;
    });

    const truncated = makeDownloader({
      userData: h.dir,
      fetchImpl: () => response(goodPayload.subarray(0, 5), { headers: { 'content-length': String(goodPayload.length) } })
    });
    await assert.rejects(truncated.downloader.downloadAndInstall(fixtureEffective(goodPayload)), error => {
      assert.equal(error.code, 'DOWNLOAD_SIZE_MISMATCH');
      return true;
    });
    assert.equal(fs.readFileSync(path.join(existing, 'de_dust2.mesh'), 'utf8'), 'existing-local-cache');

    const httpError = makeDownloader({ userData: h.dir, fetchImpl: () => response('nope', { status: 503 }) });
    await assert.rejects(httpError.downloader.downloadAndInstall(fixtureEffective(goodPayload)), error => {
      assert.equal(error.code, 'DOWNLOAD_HTTP_ERROR');
      return true;
    });
    assert.equal(fs.existsSync(h.store.tempRoot) ? fs.readdirSync(h.store.tempRoot).length : 0, 0);
  } finally {
    h.cleanup();
  }
});

test('download target validation enforces allowlist origin, pinned URL, size, SHA-256 and layout', () => {
  const payload = makeZip([{ name: 'de_dust2.mesh', data: 'mesh' }]);
  const good = fixtureEffective(payload);
  assert.equal(validateDownloadTarget(good), good);
  const cases = [
    [{ origin: 'evil' }, /Unknown official origin/],
    [{ repository: 'someone/else' }, /Pinned repository/],
    [{ tag: 'latest' }, /official pinned origin prefix/],
    [
      { download: { ...good.download, url: 'https://github.com/pnxenopoulos/awpy-data/releases/download/2000955/../../evil.zip' } },
      /official pinned origin prefix/
    ],
    [
      { download: { ...good.download, url: 'https://github.com/pnxenopoulos/awpy-data/releases/latest/geometry.zip' } },
      /official pinned origin prefix/
    ],
    [{ download: { ...good.download, url: 'http://github.com/pnxenopoulos/awpy-data/releases/download/2000955/geometry.zip' } }, /official pinned origin prefix/],
    [{ download: { ...good.download, size: 0 } }, /positive integer/],
    [{ download: { ...good.download, sha256: 'abc' } }, /exact lowercase hex/],
    [{ download: { ...good.download, sha256: '0'.repeat(64) } }, /exact lowercase hex/],
    [{ download: { ...good.download, archive: 'rar' } }, /Unsupported archive type/],
    [{ download: { ...good.download, files: ['../evil.mesh'] } }, /safe required files/],
    [{ managedDir: '../outside' }, /safe managed directory/],
    [{ delivery: 'bundled' }, /not a built-in download/],
    [{ supported: false }, /not available on this OS/]
  ];
  for (const [patch, pattern] of cases) {
    assert.throws(
      () => validateDownloadTarget({ ...good, ...patch, download: { ...good.download, ...(patch.download || {}) } }),
      error => error.code === 'DOWNLOAD_TARGET_INVALID' && pattern.test(error.message),
      JSON.stringify(patch)
    );
  }
  const fileGood = fixtureEffective(payload, {
    managedDir: 'obs',
    download: { ...good.download, archive: 'file', fileName: 'tool.bin', files: ['tool.bin'] }
  });
  delete fileGood.download.root;
  delete fileGood.download.executable;
  assert.equal(validateDownloadTarget(fileGood), fileGood);
  assert.throws(
    () => validateDownloadTarget({ ...fileGood, download: { ...fileGood.download, fileName: '../x' } }),
    /safe plain fileName/
  );
});

test('redirects are followed only to trusted origin hosts, without losing pinned verification', async () => {
  const payload = makeZip([{ name: 'de_dust2.mesh', data: 'mesh' }]);
  const effective = fixtureEffective(payload);
  const redirect = location => response('', { status: 302, headers: { location } });
  const h = makeDownloader({
    payload,
    fetchImpl: (url, init) => {
      if (url.endsWith('/geometry.zip')) {
        assert.equal(init.redirect, 'manual');
        return redirect('https://release-assets.githubusercontent.com/github-production-release-asset-2e65be/123?token=abc');
      }
      return response(payload);
    }
  });
  try {
    const result = await h.downloader.downloadAndInstall(effective);
    assert.equal(result.ok, true);
    assert.equal(h.calls.length, 2);
    assert.match(h.calls[1].url, /^https:\/\/release-assets\.githubusercontent\.com\//);
  } finally {
    h.cleanup();
  }

  const evil = makeDownloader({ payload, fetchImpl: () => redirect('https://evil.example/geometry.zip') });
  try {
    await assert.rejects(evil.downloader.downloadAndInstall(effective), error => {
      assert.equal(error.code, 'DOWNLOAD_REDIRECT_REJECTED');
      return true;
    });
  } finally {
    evil.cleanup();
  }

  const downgrade = makeDownloader({ payload, fetchImpl: () => redirect('http://release-assets.githubusercontent.com/x') });
  try {
    await assert.rejects(downgrade.downloader.downloadAndInstall(effective), /allowlisted host/);
  } finally {
    downgrade.cleanup();
  }

  const loop = makeDownloader({
    payload,
    fetchImpl: () => redirect('https://github.com/pnxenopoulos/awpy-data/releases/download/2000955/geometry.zip')
  });
  try {
    await assert.rejects(loop.downloader.downloadAndInstall(effective), error => {
      assert.equal(error.code, 'DOWNLOAD_REDIRECT_REJECTED');
      assert.match(error.message, /Too many redirects/);
      return true;
    });
  } finally {
    loop.cleanup();
  }

  const latest = makeDownloader({
    payload,
    fetchImpl: () => redirect('https://github.com/pnxenopoulos/awpy-data/releases/download/latest/geometry.zip')
  });
  try {
    await assert.rejects(latest.downloader.downloadAndInstall(effective), /allowlisted host/);
  } finally {
    latest.cleanup();
  }
});

test('zip extraction rejects path traversal, absolute paths, symlinks, encryption, bombs and corrupt entries', async () => {
  const tryExtract = (payload, limits) => {
    const dir = tempDir('demolab-dep-zip-');
    const dest = path.join(dir, 'out');
    try {
      return extractZipArchive(payload, dest, { limits });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  const unsafeEntries = [
    [{ name: '../evil.mesh', data: 'x' }, /Unsafe archive entry path/],
    [{ name: 'a/../../evil.mesh', data: 'x' }, /Unsafe archive entry path/],
    [{ name: '/etc/passwd', data: 'x' }, /Unsafe archive entry path/],
    [{ name: 'C:/evil.mesh', data: 'x' }, /Unsafe archive entry path/],
    [{ name: 'dir\\evil.mesh', data: 'x' }, /Unsafe archive entry path/],
    [{ name: 'nul', data: 'x' }, /Unsafe archive entry path/],
    [{ name: '.demolab-install.json', data: 'x' }, /Unsafe archive entry path/],
    [{ name: 'link', data: 'target', externalAttrs: (0o120777 << 16) >>> 0 }, /Symlink entries are not allowed/],
    [{ name: 'dev', data: 'x', externalAttrs: (0o020666 << 16) >>> 0 }, /Special file entries/],
    [{ name: 'secret.mesh', data: 'x', flags: 1 }, /Encrypted zip entries/],
    [{ name: 'a.mesh', data: 'x', method: 12 }, /Unsupported zip compression method/],
    [{ name: 'badcrc.mesh', data: 'x', crc: 1234 }, /checksum mismatch/]
  ];
  for (const [entry, pattern] of unsafeEntries) {
    const zip = makeZip([entry]);
    assert.throws(() => tryExtract(zip), pattern, JSON.stringify(entry));
  }
  const duplicate = makeZip([
    { name: 'a.mesh', data: '1' },
    { name: 'a.mesh', data: '2' }
  ]);
  assert.throws(() => tryExtract(duplicate), /Duplicate archive entry/);

  // Compression ratio bomb and explicit size/count limits.
  const bomb = makeZip([{ name: 'bomb.mesh', data: Buffer.alloc(1024 * 64), method: 8 }]);
  assert.throws(() => tryExtract(bomb, { maxCompressionRatio: 5 }), /compression ratio/);
  const big = makeZip([{ name: 'big.mesh', data: Buffer.alloc(2048) }]);
  assert.throws(() => tryExtract(big, { maxEntryBytes: 1024 }), /entry exceeds the size limit/);
  assert.throws(() => tryExtract(big, { maxTotalBytes: 1024 }), /total uncompressed size limit/);
  assert.throws(() => tryExtract(big, { maxEntries: 0 }), /too many entries/);
  assert.throws(() => tryExtract(Buffer.from('not a zip at all, definitely not')), error => error.code === 'DOWNLOAD_ARCHIVE_INVALID');
});

test('tar.gz extraction is safe, strips the manifest root and rejects links/traversal/size bombs', async () => {
  const tarGz = makeTarGz([
    { name: 'tool-1.0/', type: '5' },
    { name: 'tool-1.0/bin/', type: '5' },
    { name: 'tool-1.0/bin/tool', data: '#!/bin/sh\necho ok\n', mode: 0o755 },
    { name: 'tool-1.0/LICENSE.txt', data: 'MIT' }
  ]);
  const effective = fixtureEffective(tarGz, {
    id: 'tar-tool',
    managedDir: 'dependencies/tar-tool',
    download: {
      url: 'https://github.com/pnxenopoulos/awpy-data/releases/download/2000955/geometry.zip',
      size: tarGz.length,
      sha256: sha256(tarGz),
      archive: 'tar.gz',
      root: 'tool-1.0',
      executable: 'bin/tool',
      files: ['bin/tool', 'LICENSE.txt']
    }
  });
  const h = makeDownloader({ payload: tarGz });
  try {
    const result = await h.downloader.downloadAndInstall(effective);
    const root = path.join(h.dir, 'dependencies', 'tar-tool');
    assert.equal(result.managed.path, root);
    assert.equal(fs.readFileSync(path.join(root, 'LICENSE.txt'), 'utf8'), 'MIT');
    assert.equal(fs.existsSync(path.join(root, 'bin', 'tool')), true);
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(root, 'bin', 'tool')).mode & 0o111, 0o111);
  } finally {
    h.cleanup();
  }

  const tryExtract = payload => {
    const dir = tempDir('demolab-dep-tar-');
    try {
      return extractTarGzArchive(payload, path.join(dir, 'out'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  assert.throws(() => tryExtract(makeTarGz([{ name: '../evil', data: 'x' }])), /Unsafe archive entry path/);
  assert.throws(() => tryExtract(makeTarGz([{ name: '/etc/evil', data: 'x' }])), /Unsafe archive entry path/);
  assert.throws(() => tryExtract(makeTarGz([{ name: 'link', type: '2', data: '' }])), /Unsupported tar entry type/);
  assert.throws(() => tryExtract(makeTarGz([{ name: 'hard', type: '1', data: '' }])), /Unsupported tar entry type/);
  assert.throws(() => tryExtract(makeTarGz([{ name: 'a', data: 'x' }, { name: 'a', data: 'y' }])), /Duplicate archive entry/);
  assert.throws(() => tryExtract(Buffer.from('not gzip data at all')), error => error.code === 'DOWNLOAD_ARCHIVE_INVALID');
});

test('archive layout validation requires the exact pinned files and supports plain file targets', async () => {
  const payload = makeZip([{ name: 'de_dust2.mesh', data: 'mesh' }]);
  const missing = fixtureEffective(payload, { download: { files: ['de_dust2.mesh', 'de_nuke.mesh'] } });
  const h = makeDownloader({ payload });
  try {
    await assert.rejects(h.downloader.downloadAndInstall(missing), error => {
      assert.equal(error.code, 'DOWNLOAD_LAYOUT_INVALID');
      assert.match(error.message, /missing a required file: de_nuke\.mesh/);
      return true;
    });
    assert.equal(fs.existsSync(path.join(h.dir, 'geometry')), false, 'no partial install');
  } finally {
    h.cleanup();
  }

  const plain = Buffer.from('binary-ish payload');
  const plainEff = fixtureEffective(plain, {
    id: 'tool',
    managedDir: 'dependencies/tool',
    download: {
      url: 'https://github.com/pnxenopoulos/awpy-data/releases/download/2000955/tool.bin',
      size: plain.length,
      sha256: sha256(plain),
      archive: 'file',
      fileName: 'tool.bin',
      files: ['tool.bin']
    }
  });
  const h2 = makeDownloader({ payload: plain });
  try {
    const result = await h2.downloader.downloadAndInstall(plainEff);
    assert.equal(fs.readFileSync(path.join(h2.dir, 'dependencies', 'tool', 'tool.bin'), 'utf8'), 'binary-ish payload');
    assert.equal(result.ok, true);
  } finally {
    h2.cleanup();
  }

  const xzEff = fixtureEffective(plain, { download: { archive: 'tar.xz', files: ['bin/tool'] } });
  const h3 = makeDownloader({ payload: plain });
  try {
    await assert.rejects(h3.downloader.downloadAndInstall(xzEff), error => {
      assert.equal(error.code, 'DOWNLOAD_ARCHIVE_UNSUPPORTED');
      return true;
    });
    assert.equal(h3.calls.length, 0, 'unsupported archive fails before touching the network');
  } finally {
    h3.cleanup();
  }
});

test('without an injected transport the executor reports DOWNLOAD_EXECUTOR_UNAVAILABLE and never fetches', async () => {
  const payload = makeZip([{ name: 'de_dust2.mesh', data: 'mesh' }]);
  const dir = tempDir('demolab-dep-notransport-');
  try {
    const store = createRuntimeDependencyStore({ userData: dir });
    const downloader = createRuntimeDependencyDownloader({ store, fetchImpl: null });
    assert.equal(downloader.hasTransport, false);
    await assert.rejects(downloader.downloadAndInstall(fixtureEffective(payload)), error => {
      assert.equal(error.code, 'DOWNLOAD_EXECUTOR_UNAVAILABLE');
      assert.match(error.message, /no network request was made/i);
      return true;
    });
    assert.equal(fs.existsSync(path.join(dir, 'geometry')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.ok(DEFAULT_LIMITS.maxEntries >= 1000);
});

test('install/extraction failures roll back and preserve the previous working installation', async () => {
  const dir = tempDir('demolab-dep-rollback-');
  const store = createRuntimeDependencyStore({ userData: dir });
  const existing = path.join(dir, 'geometry');
  fs.mkdirSync(existing, { recursive: true });
  fs.writeFileSync(path.join(existing, 'de_dust2.mesh'), 'old-working-mesh');
  fs.writeFileSync(path.join(existing, '.demolab-install.json'), JSON.stringify({ version: '2000955', old: true }));
  try {
    // Valid checksum but corrupt archive: extraction fails before touching the managed folder.
    const corrupt = Buffer.from('definitely not a zip archive');
    const corruptEff = fixtureEffective(corrupt);
    const d1 = createRuntimeDependencyDownloader({
      store,
      fetchImpl: async () => response(corrupt)
    });
    await assert.rejects(d1.downloadAndInstall(corruptEff), error => {
      assert.equal(error.code, 'DOWNLOAD_ARCHIVE_INVALID');
      return true;
    });
    assert.equal(fs.readFileSync(path.join(existing, 'de_dust2.mesh'), 'utf8'), 'old-working-mesh');
    assert.equal(fs.readdirSync(store.tempRoot).length, 0, 'staging cleaned after extraction failure');

    // Rename failure during the atomic swap restores the previous folder.
    const payload = makeZip([{ name: 'de_dust2.mesh', data: 'new-mesh' }]);
    const failingFs = {
      ...fs,
      renameSync(src, dst) {
        if (path.basename(src) === 'install') throw Object.assign(new Error('simulated disk full'), { code: 'ENOSPC' });
        return fs.renameSync(src, dst);
      }
    };
    const d2 = createRuntimeDependencyDownloader({
      store,
      fetchImpl: async () => response(payload),
      fs: failingFs
    });
    await assert.rejects(d2.downloadAndInstall(fixtureEffective(payload)), error => {
      assert.equal(error.code, 'DOWNLOAD_INSTALL_FAILED');
      assert.match(error.message, /simulated disk full/);
      return true;
    });
    assert.equal(fs.readFileSync(path.join(existing, 'de_dust2.mesh'), 'utf8'), 'old-working-mesh');
    assert.equal(fs.existsSync(path.join(existing, '.demolab-install.json')), true);
    assert.equal(fs.readdirSync(store.tempRoot).length, 0, 'staging cleaned after failed swap');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
