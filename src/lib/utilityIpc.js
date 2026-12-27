'use strict';

// Utility (grenade lineup) IPC handlers + screenshot backup/download helpers (extracted from main.js).
// Network URLs/timeouts/content checks and DEMOLAB_FAKE_UPLOAD behavior are unchanged.

function registerUtilityIpc(ctx) {
  const {
    handle,
    fs,
    path,
    net,
    nativeImage,
    log,
    env,
    mySteamId,
    utility,
    gallery,
    quaxUpload,
    imageBackup,
    matchesImage,
    REMOTE_IMAGE,
    steamScreenshots,
    shareCode,
    shortCode,
    readCodes,
    sameLineup
  } = ctx;

  const backupImage = imageBackup(
    () => utility.list(),
    async f => {
      let file = path.join(utility.imageDir, path.basename(f)),
        temporary = null;
      try {
        if (!fs.existsSync(file)) throw new Error(`Screenshot ${f} is missing and has no backup.`);
        if (path.extname(f).toLowerCase() === '.gif') {
          temporary = path.join(require('os').tmpdir(), `demolab-picture-${require('crypto').randomUUID()}.png`);
          fs.writeFileSync(temporary, nativeImage.createFromPath(file).toPNG());
          file = temporary;
        }
        let remote;
        const fakeDir = process.env.DEMOLAB_FAKE_UPLOAD;
        if (fakeDir) {
          fs.mkdirSync(fakeDir, { recursive: true });
          const name = require('crypto').createHash('sha1').update(fs.readFileSync(file)).digest('hex') + path.extname(file);
          fs.copyFileSync(file, path.join(fakeDir, name));
          remote = `q/${name}`;
        } else remote = await quaxUpload(file);
        if (!REMOTE_IMAGE.test(remote)) throw new Error('Screenshot backup needs JPG, PNG or WebP.');
        return remote;
      } finally {
        if (temporary)
          try {
            fs.unlinkSync(temporary);
          } catch {}
      }
    }
  );
  const backupImages = async ids => {
    for (const id of ids) {
      const item = utility.list().find(x => x.id === id);
      if (!item) continue;
      for (const f of item.images || []) {
        if (REMOTE_IMAGE.test(item.remote?.[f] || '')) continue;
        try {
          const remote = await backupImage(f);
          const current = utility.list().find(x => x.id === id);
          if (current?.images?.includes(f)) utility.patch(id, { remote: { [f]: remote } });
        } catch (e) {
          log('utility: screenshot backup failed', f, e.message);
        }
      }
    }
  };
  const backgroundBackup = () => {
    void backupImages(utility.list().map(x => x.id)).catch(e => log('utility: screenshot backup failed', e.message));
  };
  const downloadImage = async id => {
    if (typeof id !== 'string' || !REMOTE_IMAGE.test(id)) return null;
    let reader;
    try {
      const res = await net.fetch(`https://qu.ax/x/${id.slice(2)}`, { signal: AbortSignal.timeout(20000) });
      if (!res.ok || Number(res.headers.get('content-length')) > 15 * 1048576) return null;
      reader = res.body.getReader();
      const chunks = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 15 * 1048576) return null;
        chunks.push(Buffer.from(value));
      }
      if (!size) return null;
      const bytes = Buffer.concat(chunks),
        ext = path.extname(id);
      if (!matchesImage(bytes, ext)) {
        log('utility: picture content mismatch', id);
        return null;
      }
      return utility.addImage({ bytes, ext });
    } catch (e) {
      log('utility: picture download failed', e.message);
      return null;
    } finally {
      if (reader) await reader.cancel().catch(() => {});
    }
  };
  handle('utility:list', () => ({
    items: utility
      .list()
      .map(x => ({ ...x, missingImages: (x.images || []).filter(f => !fs.existsSync(path.join(utility.imageDir, path.basename(f)))) })),
    imageDir: utility.imageDir
  }));
  handle('utility:save', item => {
    const saved = utility.save(item);
    backgroundBackup();
    return saved;
  });
  handle('utility:patch', (id, fields) => utility.patch(id, fields));
  handle('utility:delete', id => utility.remove(id));
  handle('utility:addImage', img => {
    const name = utility.addImage(img);
    backgroundBackup();
    return name;
  });
  handle('utility:screenshots', () => steamScreenshots(env.steamPath, mySteamId()));
  // Share codes (lib/utility.js): the code of some lineups, and the lineups in a pasted code (not saved yet;
  // dupe = already in the library).
  handle('utility:code', async ids => {
    await backupImages(ids);
    const items = utility.list();
    const list = ids.map(id => items.find(x => x.id === id)).filter(Boolean);
    if (!list.length) throw new Error('No lineup to share.');
    const missingImages = list.reduce((n, x) => n + (x.images || []).filter(f => !REMOTE_IMAGE.test(x.remote?.[f] || '')).length, 0);
    let code;
    try {
      code = await shortCode(list, { upload: file => gallery.upload(file, {}), cacheFile: path.join(utility.dir, 'codes.json') });
    } catch (e) {
      log('utility: short code failed', e.message);
      code = shareCode(list);
    }
    return { code, missingImages };
  });
  const fetchLineupFile = async id => {
    let res;
    try {
      res = await net.fetch(`https://files.catbox.moe/${id}.json`, { cache: 'no-store' });
    } catch (e) {
      throw new Error(
        `Could not reach catbox.moe, where DLU2- codes keep their lineups (${e.message}). Some internet providers block it: changing your DNS to 1.1.1.1 usually fixes that.`
      );
    }
    if (res.status === 404) throw new Error(`The lineups of DLU2-${id} are no longer on catbox.moe. Ask for the code again.`);
    if (!res.ok) throw new Error(`catbox.moe did not send the lineups of DLU2-${id} (HTTP ${res.status}). Try again later.`);
    const text = await res.text();
    try {
      if (text.length <= 4 * 1048576) return JSON.parse(text);
    } catch {}
    throw new Error(`DLU2-${id} is not a lineup code.`);
  };
  handle('utility:readCode', async text => {
    const items = utility.list();
    return (await readCodes(text, { fetchShort: fetchLineupFile })).map(x => ({ ...x, dupe: items.some(y => sameLineup(x, y)) }));
  });
  handle('utility:import', async list => {
    let n = 0;
    for (const x of (Array.isArray(list) ? list : []).slice(0, 500)) {
      if (utility.list().some(y => sameLineup(x, y))) continue;
      const { id, dupe, ...fields } = x;
      const images = [],
        remote = {};
      for (const picture of (Array.isArray(x.pictures) ? x.pictures : []).slice(0, 24)) {
        const f = await downloadImage(picture);
        if (f) {
          images.push(f);
          remote[f] = picture;
        }
      }
      if (utility.list().some(y => sameLineup(x, y))) continue;
      utility.save({ ...fields, images, remote, source: null, fav: false });
      n++;
    }
    return n;
  });


}

module.exports = { registerUtilityIpc };
