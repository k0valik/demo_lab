'use strict';

// Clips library, editor handoff, gallery/share and montage/video-size IPC handlers (extracted from
// main.js). Gallery/clip context helpers stay with their handlers; events/errors unchanged.

function registerClipsIpc(ctx) {
  const {
    handle,
    fs,
    path,
    app,
    s,
    log,
    send,
    ffmpeg,
    shell,
    share,
    gallery,
    ClipTiming,
    writeEditorHandoffBundle,
    quaxUpload,
    GALLERY_SHORT,
    isPageLink,
    scanDemos,
    parseDemo,
    candidateViewOf,
    library,
    outputDir,
    sizeProbeCache,
    mySteamId,
    avatars,
    themeArt,
    demoData,
    demoRounds,
    buildRounds,
    getEncoderReady,
    getFfmpegFound
  } = ctx;

  handle('clips:list', () => library().list());
  handle('clips:exportHandoff', async (folder, opts = {}) => {
    if (typeof folder !== 'string' || !folder.trim()) throw new Error('Choose a folder for the editor handoff.');
    const wanted = Array.isArray(opts?.clipIds) ? new Set(opts.clipIds.map(String)) : null;
    const clips = library()
      .list()
      .filter(c => c && (c.kind === 'clip' || !c.kind) && (!wanted || wanted.has(String(c.id))));
    if (!clips.length) throw new Error('No recorded clips to export.');
    try {
      const result = writeEditorHandoffBundle({
        folder,
        clips,
        options: {
          generatedAt: typeof opts?.generatedAt === 'string' ? opts.generatedAt : new Date().toISOString(),
          title: typeof opts?.title === 'string' ? opts.title : undefined
        }
      });
      log(`editor handoff: ${result.clipCount} clip(s) → ${result.folder}`);
      return {
        folder: result.folder,
        files: result.files,
        fileNames: result.fileNames,
        clipCount: result.clipCount,
        totalDurationSec: result.totalDurationSec,
        durationLabel: result.durationLabel
      };
    } catch (error) {
      if (/^(No recorded clips to export\.|Choose a folder for the editor handoff\.|The editor handoff export path is not a folder\.)$/.test(error.message))
        throw error;
      log('editor handoff export failed', error.message);
      throw new Error(`Could not export the editor handoff: ${error.message}`);
    }
  });
  handle('clips:delete', async id => {
    const item = library().remove(id);
    if (item) {
      await shell.trashItem(item.file).catch(() => {});
      if (item.thumb) await shell.trashItem(item.thumb).catch(() => {});
    }
    return true;
  });

  // "My highlights" web page (lib/gallery.js). look: { theme, stats } from the renderer (galleryLook), so
  // the page wears the app's theme and shows the Overview's numbers.
  // The pictures it shows: my Steam picture (hidden with "show my Steam profile" off) and the theme's
  // team logo or map screenshot, as files on this PC.
  const galleryFiles = look => {
    const me = mySteamId();
    const t = look?.theme || {};
    let artFile = null;
    try {
      if (t.scene === 'team' && /^\w+$/.test(t.logo || '')) artFile = themeArt.team(t.logo);
      else if (t.scene === 'map' && /^\w+$/.test(t.shot || '')) artFile = themeArt.shot(t.shot);
    } catch {}
    const show = gallery.load().showSteam !== false && /^7656\d{13}$/.test(me);
    return { avatarFile: show ? avatars.get([me])[me] || null : null, artFile };
  };
  const galleryOpts = look => {
    const me = mySteamId();
    const show = gallery.load().showSteam !== false && /^7656\d{13}$/.test(me);
    return { steamid: show ? me : undefined, look, files: galleryFiles(look) };
  };
  const galleryState = look => {
    const g = gallery.load();
    const opts = galleryOpts(look);
    return {
      name: g.name,
      showSteam: g.showSteam !== false,
      hasUserhash: !!g.userhash,
      items: g.items,
      busy: gallery.busy,
      featured: g.featured || null,
      // not ready yet (new clip, theme, Steam picture, stats or Discord copy): gallery:sync uploads what's
      // missing and the page's data and the shortener's link, which give the short link
      missing:
        gallery.picturesMissing(opts.files) ||
        g.items.some(x => !x.ctx || x.dc === undefined) ||
        !gallery.isTiny(opts) ||
        !gallery.fullLink(opts)?.startsWith(GALLERY_SHORT),
      short: gallery.isShort(opts),
      link: gallery.link(opts)
    };
  };
  // What the page tells about a clip: its kills (time in the clip, weapon, victim, headshot, wallbang…,
  // where on the map) and its round (side, score before it, both teams' buys, won or lost).
  async function clipContext(c) {
    if (c?.kind !== 'clip' || !c.demoId || !c.candidateId) return {};
    const d = scanDemos().find(x => x.id === c.demoId);
    if (!d) return {};
    const data = await parseDemo(d.path);
    const h = await candidateViewOf(d.path, data, c.candidateId);
    if (!h || Math.abs(h.duration - (c.duration || 0)) > 0.75) return {};
    let round = null,
      eco = null;
    try {
      const { core, events } = await demoData(d.path);
      let facts = null;
      try {
        facts = await demoRounds(d.path);
      } catch {}
      eco = buildRounds(core, events, facts, c.steamid);
      round = eco.rounds.find(r => r.num === h.round) || null;
    } catch (e) {
      log('gallery: round of', c.id, e.message);
    }
    const kl = share.clipKills(h, data.tickrate || 64).map(k => {
      const place = round?.kills.find(x => x.tick === k.tick)?.place;
      return {
        t: Math.round(k.t * 10) / 10,
        w: k.weapon,
        v: k.victim,
        f: [k.headshot ? 'Headshot' : null, ...(k.flags || [])].filter(Boolean),
        p: place && place !== 'Unknown' ? place : undefined
      };
    });
    let cx;
    if (round) {
      const us = round.teams[eco.myTeam],
        them = round.teams[eco.otherTeam];
      const before = { ...round.score };
      if (round.winner) before[round.winner]--;
      cx = {
        s: us.side,
        sc: [before[eco.myTeam], before[eco.otherTeam]],
        b: us.type || undefined,
        eb: them.type || undefined,
        w: round.winner ? +(round.winner === eco.myTeam) : undefined
      };
    }
    return { kl, cx };
  }
  // Uploads what the page still needs, then the page's data (the short link). Clips published before
  // kills and rounds were shown, or before Discord copies, get them here, once.
  async function gallerySync(look) {
    if (!gallery.load().items.length) return;
    const lib = library().list();
    for (const x of gallery.load().items.filter(i => !i.ctx)) {
      const extra = await clipContext(lib.find(c => c.id === x.id)).catch(e => {
        log('gallery: context', x.id, e.message);
        return {};
      });
      gallery.patch(x.id, { ...extra, ctx: true });
    }
    if (getFfmpegFound() && gallery.load().items.some(i => i.dc === undefined)) {
      await getEncoderReady();
      for (const x of gallery.load().items.filter(i => i.dc === undefined)) {
        await gallery.addDiscordCopy(x.id, lib.find(c => c.id === x.id)?.file).catch(e => log('gallery: Discord copy', x.id, e.message));
      }
    }
    const opts = galleryOpts(look);
    await gallery.syncAssets(opts.files);
    await gallery.syncShort(opts);
  }
  handle('gallery:get', look => galleryState(look));
  handle('gallery:sync', async look => {
    await gallerySync(look);
    return galleryState(look);
  });
  handle('gallery:publish', async (id, look) => {
    const c = library()
      .list()
      .find(x => x.id === id);
    if (!c) throw new Error('This clip is no longer in the library.');
    if (!getFfmpegFound()) throw new Error('FFMPEG_MISSING: FFmpeg is not installed or incomplete. Click "Install recording components" in Settings → Dependencies.');
    await getEncoderReady();
    try {
      const extra = await clipContext(c).catch(e => {
        log('gallery: context', id, e.message);
        return {};
      });
      await gallery.publish(c, { extra, onProgress: p => send('gallery:update', { id, ...p }) });
      send('gallery:update', { id, step: 'Making the short link…', progress: 1 });
      await gallerySync(look);
    } catch (e) {
      log('gallery: publish failed', id, e.message);
      send('gallery:update', { id, error: e.message });
      throw e;
    }
    return galleryState(look);
  });
  handle('gallery:remove', async (id, look) => {
    const r = await gallery.unpublish(id);
    return { ...galleryState(look), deleted: r.deleted };
  });
  handle('gallery:move', (id, delta, look) => {
    gallery.move(id, delta);
    return galleryState(look);
  });
  handle('gallery:feature', (id, look) => {
    gallery.feature(id);
    return galleryState(look);
  });
  handle('gallery:set', (patch, look) => {
    gallery.set(patch);
    return galleryState(look);
  });
  handle('gallery:open', url => {
    if (isPageLink(url)) shell.openExternal(url);
    return true;
  });

  // Kill times of a clip for "Export for sharing". Clips recorded before kill times were saved get them
  // from their highlight, as long as it still has the clip's length (the timing settings may have changed).
  async function clipKillsOf(c) {
    if (c.kills) return c.kills;
    if (!c.demoId || !c.candidateId) return null;
    const d = scanDemos().find(x => x.id === c.demoId);
    if (!d) return null;
    const data = await parseDemo(d.path);
    const h = await candidateViewOf(d.path, data, c.candidateId);
    if (!h || Math.abs(h.duration - (c.duration || 0)) > 0.75) return null;
    return share.clipKills(h, data.tickrate || 64).map(k => ({ t: k.t, victim: k.victim, weapon: k.weapon, headshot: k.headshot }));
  }
  handle('clips:shareInfo', async id => {
    const c = library()
      .list()
      .find(x => x.id === id);
    if (!c) throw new Error('This clip is no longer in the library.');
    return { kills: c.kind === 'clip' ? await clipKillsOf(c).catch(() => null) : null };
  });
  // opts: { format, slowmo, speed, title, subtitle, feed, music: { file, volume, gameVolume } | null }
  handle('clips:share', async (id, opts) => {
    const lib = library();
    const c = lib.list().find(x => x.id === id);
    if (!c) throw new Error('This clip is no longer in the library.');
    if (!getFfmpegFound()) throw new Error('FFMPEG_MISSING: FFmpeg is not installed or incomplete. Click "Install recording components" in Settings → Dependencies.');
    if (opts.music?.file && !fs.existsSync(opts.music.file)) throw new Error('The music file was not found.');
    const kills = c.kind === 'clip' ? await clipKillsOf(c).catch(() => null) : null;
    const lastKill = kills?.at(-1);
    const dir = path.join(outputDir(), 'Shared');
    fs.mkdirSync(dir, { recursive: true });
    const label = { vertical: 'vertical', verticalFit: 'vertical', square: 'square' }[opts.format] || 'share';
    const base = `${path.basename(c.file, '.mp4')} (${label})`.replace(/[<>:"/\\|?*]/g, '');
    let file = path.join(dir, base + '.mp4');
    for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, `${base} ${n}.mp4`);
    send('share:update', { state: 'running', progress: 0 });
    try {
      const r = await share.exportShare(c.file, file, {
        format: opts.format,
        slowmo: opts.slowmo && lastKill ? { at: lastKill.t, speed: opts.speed || 0.5 } : null,
        title: (opts.title || '').trim(),
        subtitle: (opts.subtitle || '').trim(),
        feed:
          opts.feed && kills
            ? kills.map(k => ({ t: k.t, text: `${c.player || 'You'}  [${k.weapon}]  ${k.victim}${k.headshot ? '  (HS)' : ''}` }))
            : [],
        music: opts.music?.file ? opts.music : null,
        onProgress: p => send('share:update', { state: 'running', progress: p })
      });
      const thumb = path.join(outputDir(), '.thumbs', path.basename(file, '.mp4') + '.jpg');
      fs.mkdirSync(path.dirname(thumb), { recursive: true });
      await ffmpeg.thumbnail(file, thumb, Math.min(2, r.duration / 2)).catch(() => {});
      const item = lib.add({
        ...c,
        id: `s${Date.now().toString(36)}`,
        kind: 'share',
        sourceId: c.id,
        sourceKind: c.kind,
        file,
        thumb: fs.existsSync(thumb) ? thumb : null,
        format: opts.format || 'original',
        width: r.width,
        height: r.height,
        duration: r.duration,
        createdAt: Date.now(),
        title: c.title
      });
      send('share:update', { state: 'done', progress: 1 });
      return item;
    } catch (e) {
      send('share:update', { state: 'error', error: e.message });
      throw e;
    }
  });

  // What a target size gives: bitrate, resolution and fps for each length (seconds). For a montage (ids),
  // the length is the clips together and the source size is the first clip's.
  handle('video:sizePlan', async ({ mb, seconds = [], ids, overrides = [] }) => {
    let src = { width: s().hlae.width, height: s().hlae.height, fps: s().hlae.fps };
    let montageBytes = 0;
    if (ids?.length) {
      const all = library().list();
      const clips = ids.map(id => all.find(c => c.id === id)).filter(Boolean);
      const first = clips[0] && (await ffmpeg.probe(clips[0].file).catch(() => null));
      if (first?.width) src = first;
      seconds = [clips.reduce((t, c) => t + (c.duration || 0), 0)];
      for (const c of clips) {
        try {
          montageBytes += fs.statSync(c.file).size;
        } catch {}
      }
    }
    const bestPlans = async () => {
      const width = src.width || 1920,
        height = src.height || 1080,
        fps = src.fps || 60;
      const samples = [];
      // Normalise history by its own dimensions, which may differ from today's recording settings.
      if (!ids?.length)
        await Promise.all(
          library()
            .list()
            .filter(c => c.kind === 'clip' && (!c.duration || c.duration >= 3))
            .slice(0, 8)
            .map(async c => {
              try {
                const stat = fs.statSync(c.file);
                let info;
                if (!c.width || !c.height || !c.fps || !c.duration) {
                  const key = `${c.file}|${stat.mtimeMs}`;
                  if (!sizeProbeCache.has(key))
                    sizeProbeCache.set(
                      key,
                      ffmpeg.probe(c.file).catch(() => null)
                    );
                  info = await sizeProbeCache.get(key);
                }
                const w = c.width || info?.width,
                  h = c.height || info?.height,
                  f = c.fps || info?.fps;
                const duration = c.duration || info?.duration;
                if (!(w > 0 && h > 0 && f > 0 && duration >= 3)) return;
                const bpp = ((stat.size * 8) / duration - 192000) / (w * h * f);
                if (Number.isFinite(bpp)) samples.push(bpp);
              } catch {}
            })
        );
      samples.sort((a, b) => a - b);
      const mid = Math.floor(samples.length / 2);
      const median = samples.length ? (samples[mid] + samples[Math.floor((samples.length - 1) / 2)]) / 2 : 0.12;
      const videoKbps = Math.round((Math.max(0.02, Math.min(0.4, median)) * width * height * fps) / 1000);
      return seconds.map(t => ({
        seconds: t,
        width,
        height,
        fps,
        videoKbps: ids?.length ? Math.max(0, Math.round((t > 0 ? (montageBytes * 8) / t / 1000 : 192) - 192)) : videoKbps,
        audioKbps: 192,
        bytes: ids?.length ? montageBytes : (((videoKbps + 192) * 1000) / 8) * t,
        quality: 'best',
        estimated: true
      }));
    };
    const best = await bestPlans();
    return seconds.map((t, i) => {
      const video = !ids?.length && overrides?.[i];
      const source = { width: src.width || 1920, height: src.height || 1080, fps: src.fps || 60 };
      const floor = { minHeight: s().videoSize?.minHeight, minFps: s().videoSize?.minFps };
      if (video && typeof video === 'object') return ffmpeg.clipPlan(mb, t, source, floor, video, best[i]);
      if (!mb) return { ...best[i], src: source };
      const plan = ffmpeg.sizePlan(mb, t, src, floor);
      return {
        ...ffmpeg.preferBest(
          { seconds: t, ...plan, bytes: Math.min(mb * 1048576, (((plan.videoKbps + plan.audioKbps) * 1000) / 8) * t) },
          best[i],
          mb
        ),
        src: source
      };
    });
  });

  handle('montage:make', async (ids, name, opts = {}) => {
    const lib = library();
    const all = lib.list();
    const clips = ids.map(id => all.find(c => c.id === id)).filter(Boolean);
    if (clips.length < 2) throw new Error('Pick at least 2 clips.');
    const dir = path.join(outputDir(), 'Montages');
    fs.mkdirSync(dir, { recursive: true });
    const base = (name || `Montage ${new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', 'h')}`).replace(
      /[<>:"/\\|?*]/g,
      ''
    );
    let file = path.join(dir, base + '.mp4');
    for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, `${base} (${n}).mp4`);
    send('montage:update', { state: 'running', progress: 0 });
    try {
      const { duration } = await ffmpeg.montage(
        clips.map(c => c.file),
        file,
        {
          fade: s().montage.fade,
          mb: +opts.mb || 0,
          onProgress: p => send('montage:update', { state: 'running', progress: p }),
          floor: { minHeight: s().videoSize?.minHeight, minFps: s().videoSize?.minFps }
        }
      );
      const thumb = path.join(outputDir(), '.thumbs', path.basename(file, '.mp4') + '.jpg');
      fs.mkdirSync(path.dirname(thumb), { recursive: true });
      await ffmpeg.thumbnail(file, thumb, 1).catch(() => {});
      const item = lib.add({
        id: `m${Date.now().toString(36)}`,
        kind: 'montage',
        file,
        thumb: fs.existsSync(thumb) ? thumb : null,
        title: base,
        tags: [`${clips.length} clips`],
        score: clips.reduce((a, c) => a + (c.score || 0), 0),
        map: [...new Set(clips.map(c => c.map))].join(', '),
        duration,
        createdAt: Date.now(),
        clipIds: ids
      });
      send('montage:update', { state: 'done', progress: 1 });
      return item;
    } catch (e) {
      send('montage:update', { state: 'error', error: e.message });
      throw e;
    }
  });


}

module.exports = { registerClipsIpc };
