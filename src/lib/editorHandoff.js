// Pure, deterministic editor-oriented handoff builder for recorded clip libraries.
//
// Input: the clip library entries (and optional enriched review metadata: candidate reasons,
// evidence, confidence, windows, segments, preset/camera/warnings). Output: a documented model
// plus Markdown/HTML edit sheets, CSV rows and JSON. No filesystem, no network, no timestamps
// invented: missing facts stay explicit unknowns and never become guessed data.
'use strict';

const SCHEMA = 'demolab.editor-handoff';
const SCHEMA_VERSION = 1;
const DEFAULT_TICKRATE = 64;
const RECORDER_LEAD_IN_SEC = 3;

const MAP_LABELS = Object.freeze({
  de_dust2: 'Dust II',
  de_mirage: 'Mirage',
  de_inferno: 'Inferno',
  de_nuke: 'Nuke',
  de_overpass: 'Overpass',
  de_ancient: 'Ancient',
  de_anubis: 'Anubis',
  de_vertigo: 'Vertigo',
  de_train: 'Train',
  cs_office: 'Office',
  cs_italy: 'Italy',
  de_cache: 'Cache',
  rush_001: 'Rush'
});

const ROLE_ORDER = Object.freeze(['opener', 'build_up', 'climax', 'closer', 'chaos', 'wildcard']);
const ROLE_LABELS = Object.freeze({
  opener: 'Opener',
  build_up: 'Build-up',
  climax: 'Climax',
  closer: 'Closer',
  chaos: 'Chaos',
  wildcard: 'Wildcard'
});
const ACT_INTENTS = Object.freeze({
  opener: 'Hook the viewer with the cleanest early-round impact.',
  build_up: 'Keep the rhythm moving with solid supporting moments.',
  climax: 'Place the strongest multikills, clutches and spectacle at the peak.',
  closer: 'Resolve the edit with round-ending, clutch or closing moments.',
  chaos: 'Optional comedic/chaotic breather; keep separate from the frag flow.',
  wildcard: 'Weak, low-confidence or incomplete clips: review before including.'
});
const CSV_COLUMNS = Object.freeze([
  'id',
  'suggested_order',
  'role',
  'act',
  'title',
  'candidate_id',
  'file',
  'file_name',
  'suggested_name',
  'duration_sec',
  'map',
  'map_label',
  'match_date',
  'demo',
  'demo_id',
  'player',
  'steamid',
  'team',
  'round',
  'clip_start_tick',
  'demo_time_sec',
  'confidence',
  'primary',
  'lane',
  'score',
  'tags',
  'weapons',
  'main_weapon',
  'kill_count',
  'kill_summary',
  'kill_timeline',
  'reasons',
  'evidence',
  'review_flags',
  'facets',
  'score_breakdown',
  'preset_id',
  'preset_version',
  'preset_effects',
  'preset_camera',
  'look_summary',
  'camera_summary',
  'warnings',
  'fallbacks',
  'duplicate_flags',
  'overlap_flags',
  'edit_notes',
  'unknowns',
  'at_a_glance'
]);

const isObj = value => !!value && typeof value === 'object' && !Array.isArray(value);
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const round1 = v => Math.round(v * 10) / 10;
const round2 = v => Math.round(v * 100) / 100;
const round3 = v => Math.round(v * 1000) / 1000;

function cleanText(value, max = 400) {
  if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
  if (typeof value !== 'string') return null;
  const text = value.replace(/\u0000/g, '').trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}

function cleanPath(value, max = 1024) {
  return cleanText(value, max);
}

function baseName(file) {
  if (!file) return null;
  const parts = String(file).replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : null;
}

function finite(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function nonNegative(value) {
  const n = finite(value);
  return n !== null && n >= 0 ? n : null;
}

function positive(value) {
  const n = finite(value);
  return n !== null && n > 0 ? n : null;
}

function tickValue(value) {
  const n = finite(value);
  if (n === null || !Number.isInteger(n) || n < 0) return null;
  return n;
}

function tickrateOf(...values) {
  for (const value of values) {
    const n = positive(value);
    if (n !== null) return n;
  }
  return null;
}

function normalizeDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return null;
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(text);
    if (m && !Number.isNaN(Date.parse(`${m[1]}T00:00:00Z`))) return m[1];
    const parsed = Date.parse(text);
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString().slice(0, 10);
  }
  return null;
}

function normalizeGeneratedAt(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > 80 || Number.isNaN(Date.parse(text))) return null;
  return text;
}

function mapLabel(map) {
  if (!map) return 'Unknown map';
  const key = String(map).trim().toLowerCase();
  if (MAP_LABELS[key]) return MAP_LABELS[key];
  const short = key.replace(/^(de|cs|ar)_/, '');
  return short ? short.charAt(0).toUpperCase() + short.slice(1) : String(map);
}

function formatDuration(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return 'unknown';
  const rounded = Math.max(0, Math.round(sec * 10) / 10);
  if (rounded >= 60) {
    const m = Math.floor(rounded / 60);
    const s = Math.round(rounded - m * 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }
  return `${rounded.toFixed(1)} s`;
}

function formatTimecode(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return 'unknown';
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = safe - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

function clampTextList(values, maxItems = 40, maxLength = 300) {
  const out = [];
  const seen = new Set();
  const add = value => {
    let text = null;
    if (typeof value === 'string') text = cleanText(value, maxLength);
    else if (isObj(value)) {
      const message = cleanText(value.message ?? value.label ?? value.reason ?? value.code ?? value.text, maxLength);
      const code = cleanText(value.code, 80);
      if (message) text = code && !message.includes(code) ? `${code}: ${message}` : message;
      else if (code) text = code;
    }
    if (!text || seen.has(text)) return;
    seen.add(text);
    if (out.length < maxItems) out.push(text);
  };
  if (Array.isArray(values)) values.forEach(add);
  else if (typeof values === 'string') add(values);
  return out;
}

function safeClone(value, depth = 3, seen = new WeakSet()) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return cleanText(value, 500);
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  if (depth <= 0) return null;
  if (typeof value !== 'object') return null;
  if (seen.has(value)) return null;
  seen.add(value);
  if (Array.isArray(value)) {
    const out = value.slice(0, 50).map(item => safeClone(item, depth - 1, seen)).filter(item => item !== null && item !== undefined);
    return out;
  }
  const out = {};
  const keys = Object.keys(value)
    .filter(key => !key.startsWith('__'))
    .sort(cmpStr)
    .slice(0, 40);
  for (const key of keys) {
    const cloned = safeClone(value[key], depth - 1, seen);
    if (cloned !== null && cloned !== undefined) out[key] = cloned;
  }
  return out;
}

function firstValue(sources, keys) {
  for (const source of sources) {
    if (!isObj(source)) continue;
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(source, key) && source[key] !== undefined && source[key] !== null) {
        return source[key];
      }
    }
  }
  return null;
}

function collectSources(raw) {
  const sources = [];
  if (isObj(raw)) sources.push(raw);
  if (isObj(raw?.highlight)) sources.push(raw.highlight);
  if (isObj(raw?.candidate)) sources.push(raw.candidate);
  if (isObj(raw?.review)) sources.push(raw.review);
  return sources;
}

function normalizeTags(raw, sources) {
  const labels = [];
  const tokens = [];
  const seenLabels = new Set();
  const seenTokens = new Set();
  const add = item => {
    if (typeof item === 'string') {
      const label = cleanText(item, 100);
      if (!label) return;
      if (!seenLabels.has(label)) {
        seenLabels.add(label);
        labels.push(label);
      }
      const token = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      if (token && !seenTokens.has(token)) {
        seenTokens.add(token);
        tokens.push(token);
      }
      return;
    }
    if (!isObj(item)) return;
    const label = cleanText(item.label ?? item.name ?? item.key ?? item.type, 100);
    if (label && !seenLabels.has(label)) {
      seenLabels.add(label);
      labels.push(label);
    }
    for (const value of [item.key, item.type, item.label]) {
      const token = cleanText(value, 100)
        ?.toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
      if (token && !seenTokens.has(token)) {
        seenTokens.add(token);
        tokens.push(token);
      }
    }
  };
  const rawTags = firstValue(sources, ['tags']);
  if (Array.isArray(rawTags)) rawTags.slice(0, 60).forEach(add);
  const extra = firstValue(sources, ['tagLabels', 'labels']);
  if (Array.isArray(extra)) extra.slice(0, 60).forEach(add);
  return { labels, tokens };
}

function normalizeWindow(value, tickrate) {
  if (!isObj(value)) return null;
  const startTick = tickValue(value.startTick ?? value.start);
  const endTick = tickValue(value.endTick ?? value.end);
  const startSecRaw = finite(value.startSec);
  const endSecRaw = finite(value.endSec);
  const tr = tickrate || DEFAULT_TICKRATE;
  const startSec = startSecRaw ?? (startTick !== null ? round3(startTick / tr) : null);
  const endSec = endSecRaw ?? (endTick !== null ? round3(endTick / tr) : null);
  if (startTick === null && endTick === null && startSec === null && endSec === null) return null;
  return {
    startTick,
    endTick,
    startSec: startSec !== null ? round3(startSec) : null,
    endSec: endSec !== null ? round3(endSec) : null
  };
}

function normalizeSegments(rawValue, tickrate) {
  if (!Array.isArray(rawValue)) return [];
  const tr = tickrate || DEFAULT_TICKRATE;
  const out = [];
  for (const item of rawValue.slice(0, 30)) {
    if (!isObj(item)) continue;
    const startTick = tickValue(item.start ?? item.startTick);
    const endTick = tickValue(item.end ?? item.endTick);
    if (startTick === null || endTick === null || endTick <= startTick) continue;
    out.push({
      startTick,
      endTick,
      startSec: round3(startTick / tr),
      endSec: round3(endTick / tr),
      durationSec: round3((endTick - startTick) / tr)
    });
  }
  return out;
}

function secondsToClipTime(segments, tick) {
  if (!Array.isArray(segments) || !segments.length || tick === null) return null;
  let offset = 0;
  for (const seg of segments) {
    if (tick >= seg.startTick && tick <= seg.endTick) {
      const tr = seg.durationSec > 0 && seg.endTick > seg.startTick ? (seg.endTick - seg.startTick) / seg.durationSec : DEFAULT_TICKRATE;
      return offset + (tick - seg.startTick) / tr;
    }
    offset += seg.durationSec;
  }
  return null;
}

function clipTimeToTick(segments, clipTimeSec) {
  if (!Array.isArray(segments) || !segments.length || clipTimeSec === null) return null;
  let offset = 0;
  for (const seg of segments) {
    if (clipTimeSec <= offset + seg.durationSec + 1e-6) {
      const local = Math.max(0, clipTimeSec - offset);
      const ticksPerSec = seg.durationSec > 0 ? (seg.endTick - seg.startTick) / seg.durationSec : DEFAULT_TICKRATE;
      return Math.round(seg.startTick + local * ticksPerSec);
    }
    offset += seg.durationSec;
  }
  return null;
}

function normalizeFlags(value, rawFlags) {
  const out = [];
  const seen = new Set();
  const add = text => {
    const clean = cleanText(text, 60);
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };
  if (Array.isArray(rawFlags)) rawFlags.forEach(add);
  if (isObj(value)) {
    if (value.noscope) add('No-scope');
    if (value.wallbang || value.penetrated > 0) add('Wallbang');
    if (value.smoke) add('Through smoke');
    if (value.blind) add('While blind');
    if (value.inAir) add('Jumpshot');
    if (value.collateral) add('Collateral');
  }
  return out;
}

function normalizeKills(raw, sources, segments, tickrate, windows) {
  let list = null;
  for (const key of ['killTimeline', 'kills', 'members']) {
    for (const source of sources) {
      if (isObj(source) && Array.isArray(source[key]) && source[key].length) {
        list = source[key];
        break;
      }
    }
    if (list) break;
  }
  if (!Array.isArray(list)) return [];
  const tr = tickrate || DEFAULT_TICKRATE;
  const startTick = windows.clipWindow?.startTick ?? windows.actionWindow?.startTick ?? segments[0]?.startTick ?? null;
  const out = [];
  list.slice(0, 60).forEach((item, index) => {
    if (!isObj(item)) return;
    const rawVictim = item.victimName ?? item.victim ?? item.victimSteamid ?? null;
    const victim = cleanText(rawVictim, 100);
    const rawWeapon = item.weaponName ?? item.weapon ?? null;
    const weapon = cleanText(rawWeapon, 60);
    const headshot = !!item.headshot;
    let tick = tickValue(item.tick);
    let clipTimeSec = finite(item.t);
    if (clipTimeSec === null && tick !== null) clipTimeSec = secondsToClipTime(segments, tick);
    if (clipTimeSec === null && tick !== null && startTick !== null) clipTimeSec = (tick - startTick) / tr;
    if (tick === null && clipTimeSec !== null) {
      tick = clipTimeToTick(segments, clipTimeSec);
      if (tick === null && startTick !== null) tick = Math.round(startTick + clipTimeSec * tr);
      if (tick !== null && Number.isNaN(tick)) tick = null;
    }
    if (clipTimeSec !== null && clipTimeSec < 0) clipTimeSec = 0;
    const flags = normalizeFlags(item, item.flags);
    const demoTimeSec = tick !== null ? round3(tick / tr) : null;
    out.push({
      index: index + 1,
      clipTimeSec: clipTimeSec !== null ? round2(clipTimeSec) : null,
      tick,
      demoTimeSec,
      victim,
      weapon,
      headshot,
      flags
    });
  });
  out.sort((a, b) => {
    const at = a.clipTimeSec ?? Number.POSITIVE_INFINITY;
    const bt = b.clipTimeSec ?? Number.POSITIVE_INFINITY;
    if (at !== bt) return at - bt;
    const ax = a.tick ?? Number.POSITIVE_INFINITY;
    const bx = b.tick ?? Number.POSITIVE_INFINITY;
    if (ax !== bx) return ax - bx;
    return a.index - b.index;
  });
  return out.map((kill, i) => ({ ...kill, index: i + 1 }));
}

function normalizeEffects(value) {
  if (!isObj(value)) return {};
  const out = {};
  for (const key of Object.keys(value).sort(cmpStr).slice(0, 40)) {
    const v = value[key];
    if (typeof v === 'string') out[key] = cleanText(v, 80);
    else if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
    else if (typeof v === 'boolean') out[key] = v;
  }
  return out;
}

function normalizeCamera(value) {
  if (!isObj(value)) return null;
  const out = safeClone(value, 2);
  return out && Object.keys(out).length ? out : null;
}

function effectsSummary(effects) {
  const order = [
    'slowmo',
    'damage',
    'xray',
    'hud',
    'keys',
    'camVictim',
    'replayMark',
    'replayVoice',
    'voiceTail',
    'killFlash',
    'flashColor',
    'hsZoom',
    'editFx',
    'voice',
    'fov',
    'potato',
    'motionBlur',
    'viewmodelFov'
  ];
  const names = {
    slowmo: 'slow motion',
    damage: 'damage numbers',
    xray: 'x-ray',
    hud: 'HUD',
    keys: 'key overlay',
    camVictim: 'victim camera',
    replayMark: 'replay mark',
    replayVoice: 'replay voice',
    voiceTail: 'voice tail',
    killFlash: 'kill flash',
    flashColor: 'flash color',
    hsZoom: 'HS zoom',
    editFx: 'edit FX',
    voice: 'voice',
    fov: 'FOV',
    potato: 'potato look',
    motionBlur: 'motion blur',
    viewmodelFov: 'viewmodel FOV'
  };
  const keys = [...new Set([...order, ...Object.keys(effects).sort(cmpStr)])].filter(key =>
    Object.prototype.hasOwnProperty.call(effects, key)
  );
  const parts = [];
  for (const key of keys) {
    const value = effects[key];
    if (value === false || value === null || value === undefined) continue;
    if (key === 'motionBlur' && value === 'off') continue;
    if (key === 'voice' && value === 'none') continue;
    if (key === 'hud' && value === 'full') continue;
    if (typeof value === 'boolean') {
      if (value) parts.push(names[key] || key);
    } else {
      parts.push(`${names[key] || key}: ${value}`);
    }
  }
  return parts;
}

function cameraSummary(cameraPlan, presetCamera) {
  if (isObj(cameraPlan)) {
    const parts = [];
    if (cameraPlan.mode) parts.push(String(cameraPlan.mode));
    if (cameraPlan.target) parts.push(`target ${cameraPlan.target}`);
    if (cameraPlan.anchorTick !== undefined && cameraPlan.anchorTick !== null) parts.push(`anchor tick ${cameraPlan.anchorTick}`);
    if (isObj(cameraPlan.fov) && Number.isFinite(cameraPlan.fov.start) && Number.isFinite(cameraPlan.fov.end)) {
      parts.push(`FOV ${cameraPlan.fov.start}→${cameraPlan.fov.end}`);
    }
    if (cameraPlan.takeMode) parts.push(`take ${cameraPlan.takeMode}`);
    if (cameraPlan.fallback) parts.push('fallback');
    return parts.length ? `Camera plan: ${parts.join(' · ')}` : 'Camera plan';
  }
  if (isObj(presetCamera)) {
    const parts = [];
    if (presetCamera.mode) parts.push(presetCamera.mode);
    if (presetCamera.anchor) parts.push(presetCamera.anchor);
    if (presetCamera.target) parts.push(`target ${presetCamera.target}`);
    const base = parts.length ? `${parts.join(' · ')}` : 'configured';
    return `Camera preset (${base}); no recorded camera plan metadata`;
  }
  return null;
}

function safeSuggestedName({ date, map, round, player, title, file }) {
  const slug = (value, max = 48) => {
    const text = cleanText(value, 240);
    if (!text) return '';
    return text
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, max);
  };
  const mapShort = slug((map || '').replace(/^(de|cs|ar)_/i, ''), 24);
  const roundPart = Number.isInteger(round) && round > 0 ? `R${String(round).padStart(2, '0')}` : '';
  const extMatch = /\.([A-Za-z0-9]{1,5})$/.exec(file || '');
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '.mp4';
  const parts = [slug(date, 16), mapShort, roundPart, slug(player, 32), slug(title, 48)].filter(Boolean);
  return `${parts.length ? parts.join('_') : 'clip'}${ext}`;
}

function clipLaneSource(clip, scores, tokens) {
  const storedLane = cleanText(clip.lane || clip.primaryLane, 40);
  if (storedLane) return { lane: storedLane.toLowerCase(), source: 'stored' };
  const primary = clip.primary;
  if (primary) {
    const p = String(primary).toLowerCase();
    if (p === 'clutch') return { lane: 'pressure', source: 'inferred from candidate type' };
    if (p === 'sequence') return { lane: 'sequence', source: 'inferred from candidate type' };
    if (p === 'chaos' || p === 'funny') return { lane: 'chaos', source: 'inferred from candidate type' };
    if (p === 'impact') return { lane: 'impact', source: 'inferred from candidate type' };
    if (p === 'execution' || p === 'spectacle') return { lane: 'execution', source: 'inferred from candidate type' };
  }
  const text = tokens.join(' ');
  if (/chaos|funny|team_kill|teamkill|suicide/.test(text)) return { lane: 'chaos', source: 'inferred from tags' };
  if (/clutch|1v[1-5]|low_hp|critical_hp|bomb_pressure/.test(text)) return { lane: 'pressure', source: 'inferred from tags' };
  if (scores.killCount >= 2 || /fast_[2-5]k|sequence|\b[2-5]k\b|ace/.test(text)) return { lane: 'sequence', source: 'inferred from tags' };
  if (/opening_kill|closing_kill|round_winning_kill|trade_|round_won|impact/.test(text)) {
    return { lane: 'impact', source: 'inferred from tags' };
  }
  if (/no_scope|noscope|wallbang|smoke|blind|jumpshot|knife|zeus|collateral|flick|spray_transfer|long_range/.test(text)) {
    return { lane: 'execution', source: 'inferred from tags' };
  }
  return { lane: null, source: null };
}

function roleSignalsFor(clip) {
  const signals = [];
  if (clip.score !== null) signals.push(`score ${clip.score}`);
  if (clip.killCount >= 2) signals.push(`${clip.killCount}K`);
  if (clip.chaos) signals.push('chaos/funny tag');
  if (clip.ace) signals.push('ACE');
  if (clip.fastMultikill) signals.push('fast multikill');
  if (clip.clutch) signals.push(clip.clutchWon ? `clutch 1v${clip.clutchEnemies || '?'} won` : 'clutch');
  if (clip.opening) signals.push('opening kill');
  if (clip.closing) signals.push('closing / round-ending');
  if (clip.confidence) signals.push(`confidence ${clip.confidence}`);
  return signals;
}

function classifyRole(clip) {
  if (clip.chaos) return 'chaos';
  const strongTag =
    clip.ace ||
    clip.killCount >= 4 ||
    (clip.fastMultikill && clip.killCount >= 3) ||
    (clip.clutchWon && (clip.clutchEnemies || 0) >= 2);
  const strongScore = clip.score !== null && clip.score >= 75;
  if (strongTag || strongScore) return 'climax';
  if (clip.closing || (clip.clutchWon && clip.clutchEnemies === 1)) return 'closer';
  if (clip.opening) return 'opener';
  if (clip.confidence === 'low') return 'wildcard';
  if (clip.score !== null && clip.score >= 45) return 'build_up';
  if (clip.killCount >= 1 && clip.confidence !== 'low') return 'build_up';
  return 'wildcard';
}

function normalizeClip(raw, sourceIndex) {
  const sources = collectSources(raw);
  const kind = cleanText(firstValue(sources, ['kind']), 40)?.toLowerCase() || 'clip';
  if (kind === 'montage' || kind === 'share') return null;

  const rawId = cleanText(firstValue(sources, ['id']), 120);
  const file = cleanPath(firstValue(sources, ['file', 'path']));
  const fileName = baseName(file);
  const id = rawId || (fileName ? `clip:${fileName}` : `clip-${sourceIndex + 1}`);

  const nestedPlayer = firstValue(sources, ['player']);
  const playerName =
    (isObj(nestedPlayer) ? cleanText(nestedPlayer.name, 100) : cleanText(nestedPlayer, 100)) ||
    cleanText(firstValue(sources, ['playerName', 'player_name']), 100);
  const playerSteamid =
    cleanText(isObj(nestedPlayer) ? nestedPlayer.steamid : null, 40) ||
    cleanText(firstValue(sources, ['steamid', 'playerSteamid', 'player_steamid']), 40);
  const team =
    cleanText(firstValue(sources, ['team', 'side', 'roundSide']), 20) ||
    cleanText(isObj(firstValue(sources, ['round'])) ? firstValue(sources, ['round']).side : null, 20);
  const roundRaw = firstValue(sources, ['round']);
  const roundNum = isObj(roundRaw) ? finite(roundRaw.num) : finite(roundRaw);
  const round = roundNum !== null && Number.isInteger(roundNum) && roundNum > 0 ? roundNum : null;

  const map = cleanText(firstValue(sources, ['map']), 80);
  const matchDate = normalizeDate(firstValue(sources, ['matchDate', 'demoDate', 'date']));
  const demoId = cleanText(firstValue(sources, ['demoId', 'demo_id']), 200);
  const demoFile = baseName(cleanPath(firstValue(sources, ['demo', 'demoFile', 'demoPath'])));

  const tickrate = tickrateOf(
    firstValue(sources, ['tickrate']),
    isObj(raw) ? raw.clip?.tickrate : null
  );
  const tr = tickrate || DEFAULT_TICKRATE;
  const segments = normalizeSegments(firstValue(sources, ['segments']), tr);
  const clipWindow = normalizeWindow(
    firstValue(sources, ['clipWindow']) ||
      (segments.length === 1 ? { startTick: segments[0].startTick, endTick: segments[0].endTick } : null),
    tr
  );
  const actionWindow = normalizeWindow(firstValue(sources, ['actionWindow']), tr);
  const clipLimits = normalizeWindow(firstValue(sources, ['clipLimits']), tr);

  const kills = normalizeKills(raw, sources, segments, tr, { clipWindow, actionWindow });
  const killWeapons = kills.map(k => k.weapon).filter(Boolean);
  const rawWeapons = firstValue(sources, ['weapons', 'killWeapons']);
  const weapons = [];
  const seenWeapons = new Set();
  for (const item of [...(Array.isArray(rawWeapons) ? rawWeapons : []), ...killWeapons]) {
    const weapon = cleanText(item, 60);
    if (!weapon || seenWeapons.has(weapon)) continue;
    seenWeapons.add(weapon);
    weapons.push(weapon);
  }

  let durationSec = nonNegative(firstValue(sources, ['duration', 'durationSec']));
  if (durationSec === null && segments.length) {
    durationSec = round2(segments.reduce((sum, seg) => sum + seg.durationSec, 0));
  }
  if (
    durationSec === null &&
    clipWindow &&
    Number.isFinite(clipWindow.startSec) &&
    Number.isFinite(clipWindow.endSec) &&
    clipWindow.endSec > clipWindow.startSec
  ) {
    durationSec = round2(clipWindow.endSec - clipWindow.startSec);
  }

  const { labels: tags, tokens } = normalizeTags(raw, sources);
  const tagText = tokens.join(' ');
  const tagRawText = [tagText, cleanText(firstValue(sources, ['title', 'summary']), 500) || ''].join(' ').toLowerCase();
  const title = cleanText(firstValue(sources, ['title', 'summary']), 240);
  const summaryText = cleanText(firstValue(sources, ['summary']), 400) || title || '';

  const killCountTag = /ace/.test(tagText) ? 5 : (() => {
    const m = /\b([2-5])k\b/.exec(tagRawText);
    return m ? Number(m[1]) : null;
  })();
  const killCount = kills.length || killCountTag || 0;
  const killCountSource = kills.length ? 'kills' : killCountTag ? 'tags/title' : 'unknown';
  const ace = /\bace\b|_ace_|5k/.test(tagText) || killCount >= 5;
  const fastMatch = /fast_([2-5])k|fast [2-5]k/.exec(tagRawText);
  const fastMultikill = !!fastMatch;
  const clutch = /clutch|1v[1-5]/.test(tagRawText);
  const clutchLost = /clutch_lost|clutch lost|\· lost\b|lost$/.test(tagRawText);
  const clutchWon = clutch && !clutchLost;
  const enemyMatch = /1v([1-5])/.exec(tagRawText);
  const clutchEnemies = enemyMatch ? Number(enemyMatch[1]) : null;
  const opening = /opening_kill|opening kill/.test(tagRawText);
  const closing = /closing_kill|closing kill|round_winning_kill|round winning kill/.test(tagRawText);
  const chaos = /chaos|funny|team_kill|teamkill|team_flash|teamflash|suicide|failed_defuse|own_utility|whiff|fall_damage/.test(
    tagRawText
  );
  const mainWeapon = (() => {
    const counts = new Map();
    for (const weapon of [...killWeapons, ...weapons]) {
      if (!weapon) continue;
      counts.set(weapon, (counts.get(weapon) || 0) + 1);
    }
    if (!counts.size) return null;
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || cmpStr(a[0], b[0]))[0][0];
  })();

  const scoreRaw = finite(firstValue(sources, ['score']));
  const breakdownRaw = firstValue(sources, ['scoreBreakdown', 'score_breakdown']);
  const scoreFromBreakdown = isObj(breakdownRaw) ? finite(breakdownRaw.total) : null;
  const score = scoreRaw ?? scoreFromBreakdown;
  const primaryRaw = cleanText(firstValue(sources, ['primary', 'candidateType', 'type']), 60);
  const primary = primaryRaw && primaryRaw.toLowerCase() !== 'clip' && primaryRaw.toLowerCase() !== 'moment'
    ? primaryRaw.toLowerCase()
    : cleanText(firstValue([isObj(raw?.candidate) ? raw.candidate : null], ['primary']), 60)?.toLowerCase() || null;
  const confidenceRaw = firstValue(sources, ['confidence']);
  const confidence =
    cleanText(isObj(confidenceRaw) ? confidenceRaw.level : confidenceRaw, 40)?.toLowerCase() || null;
  const candidateId = cleanText(
    firstValue(sources, ['candidateId', 'candidate_id', 'candidateID']) ||
      (isObj(raw?.candidate) ? raw.candidate.id : null),
    200
  );

  const reasons = clampTextList(
    firstValue(sources, ['reasons', 'selectionReasons']) ??
      (isObj(firstValue(sources, ['scoreBreakdown'])) ? firstValue(sources, ['scoreBreakdown']).reasons : null),
    40,
    240
  );
  if (!reasons.length && isObj(breakdownRaw) && Array.isArray(breakdownRaw.reasons)) {
    for (const reason of clampTextList(breakdownRaw.reasons, 40, 240)) if (!reasons.includes(reason)) reasons.push(reason);
  }

  const effects = normalizeEffects(firstValue(sources, ['presetEffects', 'effects']));
  const presetId = cleanText(firstValue(sources, ['presetId']), 80);
  const presetVersion = finite(firstValue(sources, ['presetVersion']));
  const presetCamera = normalizeCamera(firstValue(sources, ['presetCamera']));
  const cameraPlan = normalizeCamera(firstValue(sources, ['cameraPlan']));

  const warnings = clampTextList(
    [
      ...(Array.isArray(firstValue(sources, ['warnings'])) ? firstValue(sources, ['warnings']) : []),
      ...(isObj(cameraPlan) && Array.isArray(cameraPlan.warnings) ? cameraPlan.warnings : [])
    ],
    40,
    260
  );
  const fallbacks = clampTextList(firstValue(sources, ['fallbacks']), 20, 260);
  if (isObj(cameraPlan) && cameraPlan.fallback === true && !fallbacks.some(item => /camera.*fallback|pov/i.test(item))) {
    fallbacks.push('Camera preset fell back to POV');
  }
  if (isObj(cameraPlan) && cameraPlan.takeMode === 'pov' && !fallbacks.some(item => /camera.*fallback|pov/i.test(item))) {
    fallbacks.push('Camera plan used POV fallback');
  }

  const evidenceRaw = firstValue(sources, ['evidence']);
  const evidence = isObj(evidenceRaw) ? safeClone(evidenceRaw, 2) : Array.isArray(evidenceRaw) ? clampTextList(evidenceRaw, 20, 240) : null;
  const reviewFlagsRaw = firstValue(sources, ['reviewFlags']);
  const reviewFlags = Array.isArray(reviewFlagsRaw) ? safeClone(reviewFlagsRaw, 4) : null;
  const flagged = firstValue(sources, ['flagged']) === true || !!(reviewFlags && reviewFlags.length);
  const facetsRaw = firstValue(sources, ['facets']);
  const facets = isObj(facetsRaw) ? safeClone(facetsRaw, 2) : null;
  const scoreBreakdown = isObj(breakdownRaw) ? safeClone(breakdownRaw, 2) : null;

  const clip = {
    id,
    candidateId,
    kind: 'clip',
    title,
    label: title || fileName || `Clip ${sourceIndex + 1}`,
    file,
    fileName,
    suggestedName: safeSuggestedName({
      date: matchDate,
      map,
      round,
      player: playerName,
      title: title || summaryText,
      file
    }),
    durationSec,
    durationLabel: formatDuration(durationSec),
    demoId,
    demoFile,
    map,
    mapLabel: mapLabel(map),
    matchDate,
    playerName,
    playerSteamid,
    team,
    round,
    tickrate: tickrate || null,
    tick: tickValue(firstValue(sources, ['tick'])) ?? clipWindow?.startTick ?? segments[0]?.startTick ?? actionWindow?.startTick ?? null,
    demoTimeSec: (() => {
      const absolute = finite(firstValue(sources, ['demoTimeSec', 'demoTime']));
      if (absolute !== null) return round3(absolute);
      const fromAction = actionWindow?.startSec;
      if (Number.isFinite(fromAction)) return round3(fromAction);
      const fromClip = clipWindow?.startSec;
      if (Number.isFinite(fromClip)) return round3(fromClip);
      const t = clipWindow?.startTick ?? segments[0]?.startTick;
      return t !== null && t !== undefined ? round3(t / tr) : null;
    })(),
    segments,
    actionWindow,
    clipWindow,
    clipLimits,
    tags,
    tagTokens: tokens,
    weapons,
    mainWeapon,
    kills,
    killCount,
    killCountSource,
    killSummary: (() => {
      if (!killCount) return 'No kills stored';
      const hs = kills.filter(k => k.headshot).length;
      const weaponText = mainWeapon || (weapons.length ? weapons.join(' + ') : null);
      return `${killCount} kill${killCount === 1 ? '' : 's'}${weaponText ? ` · ${weaponText}` : ''}${
        kills.length ? ` · ${hs} HS` : ''
      }`;
    })(),
    timeline: [],
    slowMoMarkers: [],
    presetId,
    presetVersion: presetVersion !== null ? presetVersion : null,
    presetEffects: effects,
    presetCamera,
    cameraPlan,
    lookSummary: (() => {
      const parts = [];
      if (presetId) parts.push(`Preset ${presetId}${presetVersion !== null ? ` (v${presetVersion})` : ''}`);
      else parts.push('Preset not stored');
      const effectParts = effectsSummary(effects);
      if (effectParts.length) parts.push(effectParts.join(', '));
      return parts.join(' · ');
    })(),
    cameraSummary: cameraSummary(cameraPlan, presetCamera),
    warnings,
    fallbacks,
    unknowns: [],
    confidence,
    primary,
    lane: null,
    laneSource: null,
    score,
    scoreBreakdown,
    facets,
    evidence,
    flagged,
    reviewFlags,
    reasons,
    role: null,
    roleLabel: null,
    roleSignals: [],
    act: null,
    actTitle: null,
    suggestedOrder: null,
    sourceIndex,
    duplicateFlags: [],
    overlapFlags: [],
    editNotes: [],
    atGlance: '',
    ace,
    fastMultikill,
    clutch,
    clutchWon,
    clutchEnemies,
    opening,
    closing,
    chaos
  };

  const laneInfo = clipLaneSource(
    { lane: firstValue(sources, ['lane']), primary, primaryLane: isObj(scoreBreakdown) ? scoreBreakdown.primaryLane : null },
    { killCount },
    tokens
  );
  clip.lane = laneInfo.lane;
  clip.laneSource = laneInfo.source;

  // Explicit unknown notes: never invent missing facts.
  const unknowns = [];
  if (!playerName && !playerSteamid) unknowns.push('Player/SteamID not stored');
  if (!map) unknowns.push('Map not stored');
  if (!matchDate) unknowns.push('Match date not stored');
  if (!team) unknowns.push('Team/side not stored');
  if (round === null) unknowns.push('Round not stored');
  if (durationSec === null) unknowns.push('Duration not stored');
  if (!kills.length) unknowns.push('Kill timing not stored');
  if (score === null) unknowns.push('Candidate score not stored');
  if (!reasons.length) unknowns.push('Selection reasons not stored');
  if (!evidence) unknowns.push('Evidence provenance not stored');
  if (!confidence) unknowns.push('Confidence not stored');
  if (!segments.length && !clipWindow && !actionWindow) unknowns.push('Clip/action window not stored');
  if (!presetId) unknowns.push('Preset not stored');
  if (isObj(presetCamera) && !cameraPlan) unknowns.push('Camera plan metadata not stored for camera preset');
  if (!clip.file) unknowns.push('Clip file path not stored');
  clip.unknowns = unknowns;
  return clip;
}

function demoKeyOf(clip) {
  if (clip.demoId) return `id:${clip.demoId}`;
  if (clip.demoFile) return `file:${clip.demoFile.toLowerCase()}`;
  return null;
}

function clipIntervals(clip) {
  const out = [];
  const pushWindow = (win, source) => {
    if (!win || !Number.isFinite(win.startSec) || !Number.isFinite(win.endSec) || win.endSec <= win.startSec) return;
    out.push({ startSec: win.startSec, endSec: win.endSec, source });
  };
  pushWindow(clip.clipWindow, 'clipWindow');
  if (!out.length && clip.segments.length) {
    for (const seg of clip.segments) {
      if (seg.endSec > seg.startSec) out.push({ startSec: seg.startSec, endSec: seg.endSec, source: 'segments' });
    }
  }
  if (!out.length) pushWindow(clip.actionWindow, 'actionWindow');
  if (!out.length && clip.demoTimeSec !== null && clip.durationSec !== null && clip.durationSec > 0) {
    out.push({ startSec: clip.demoTimeSec, endSec: clip.demoTimeSec + clip.durationSec, source: 'demoTime+duration' });
  }
  return out;
}

function detectDuplicateAndOverlap(clips) {
  const duplicates = [];
  const overlaps = [];
  const addFlag = (clip, list, entry) => {
    if (!clip[list].some(item => item.type === entry.type && item.otherId === entry.otherId)) clip[list].push(entry);
  };
  for (let i = 0; i < clips.length; i++) {
    const a = clips[i];
    for (let j = i + 1; j < clips.length; j++) {
      const b = clips[j];
      const sameCandidate =
        a.candidateId && b.candidateId && a.candidateId === b.candidateId &&
        (!a.demoId || !b.demoId || a.demoId === b.demoId);
      const aPath = a.file ? a.file.replace(/\\/g, '/') : null;
      const bPath = b.file ? b.file.replace(/\\/g, '/') : null;
      const sameFile = !!aPath && aPath === bPath;
      const sameDemo = demoKeyOf(a) !== null && demoKeyOf(a) === demoKeyOf(b);
      const sameMoment =
        sameDemo &&
        a.round !== null &&
        a.round === b.round &&
        (a.playerSteamid || a.playerName) &&
        a.playerSteamid === b.playerSteamid &&
        a.playerName === b.playerName &&
        a.kills.length > 0 &&
        b.kills.length > 0 &&
        a.kills.length === b.kills.length &&
        a.kills.every(
          (ka, idx) =>
            b.kills[idx] &&
            ka.victim === b.kills[idx].victim &&
            ka.weapon === b.kills[idx].weapon &&
            ka.headshot === b.kills[idx].headshot &&
            (ka.clipTimeSec === null || b.kills[idx].clipTimeSec === null || Math.abs(ka.clipTimeSec - b.kills[idx].clipTimeSec) <= 0.2)
        ) &&
        (a.durationSec === null || b.durationSec === null || Math.abs(a.durationSec - b.durationSec) <= 0.5);

      const dupReasons = [];
      if (sameCandidate) dupReasons.push({ type: 'same_candidate', message: 'Same candidate ID: duplicate recording of the same moment' });
      if (sameFile) dupReasons.push({ type: 'same_file', message: 'Same clip file referenced twice' });
      if (!sameCandidate && !sameFile && sameMoment) {
        dupReasons.push({ type: 'same_moment', message: 'Same demo/round/player with matching kills: likely duplicate moment' });
      }
      for (const reason of dupReasons) {
        addFlag(a, 'duplicateFlags', { ...reason, otherId: b.id });
        addFlag(b, 'duplicateFlags', { ...reason, otherId: a.id });
        duplicates.push({ ...reason, clipIds: [a.id, b.id] });
      }

      if (sameDemo) {
        const ai = clipIntervals(a);
        const bi = clipIntervals(b);
        let bestOverlap = 0;
        let minGap = null;
        if (ai.length && bi.length) {
          for (const x of ai) {
            for (const y of bi) {
              const overlap = Math.min(x.endSec, y.endSec) - Math.max(x.startSec, y.startSec);
              if (overlap > bestOverlap) bestOverlap = overlap;
              const gap = Math.max(0, Math.max(x.startSec, y.startSec) - Math.min(x.endSec, y.endSec));
              if (minGap === null || gap < minGap) minGap = gap;
            }
          }
        }
        if (bestOverlap > 0.05) {
          const overlapSec = round2(bestOverlap);
          const entry = {
            type: 'overlap',
            message: `Same demo windows overlap by ${overlapSec}s`,
            overlapSec
          };
          addFlag(a, 'overlapFlags', { ...entry, otherId: b.id });
          addFlag(b, 'overlapFlags', { ...entry, otherId: a.id });
          overlaps.push({ ...entry, clipIds: [a.id, b.id] });
        } else if (minGap !== null && minGap <= RECORDER_LEAD_IN_SEC) {
          const gapSec = round2(minGap);
          const entry = {
            type: 'near',
            message: `Same demo clips are within the ${RECORDER_LEAD_IN_SEC}s recorder seek lead-in (gap ${gapSec}s)`,
            gapSec
          };
          addFlag(a, 'overlapFlags', { ...entry, otherId: b.id });
          addFlag(b, 'overlapFlags', { ...entry, otherId: a.id });
          overlaps.push({ ...entry, clipIds: [a.id, b.id] });
        } else if (
          !ai.length &&
          !bi.length &&
          a.round !== null &&
          a.round === b.round &&
          (a.playerSteamid || a.playerName) &&
          a.playerSteamid === b.playerSteamid &&
          a.playerName === b.playerName
        ) {
          const entry = {
            type: 'same_round',
            message: 'Same demo/round/player without window timings: check for overlap manually'
          };
          addFlag(a, 'overlapFlags', { ...entry, otherId: b.id });
          addFlag(b, 'overlapFlags', { ...entry, otherId: a.id });
          overlaps.push({ ...entry, clipIds: [a.id, b.id] });
        }
      }
    }
  }
  return { duplicates, overlaps };
}

function buildTimeline(clip) {
  const events = [];
  for (const kill of clip.kills) {
    events.push({
      type: 'kill',
      clipTimeSec: kill.clipTimeSec,
      timeLabel: formatTimecode(kill.clipTimeSec),
      tick: kill.tick,
      demoTimeSec: kill.demoTimeSec,
      label: `Kill ${kill.index}${kill.victim ? ` · ${kill.victim}` : ''}`,
      detail: [kill.weapon || 'weapon unknown', kill.headshot ? 'headshot' : null, ...kill.flags].filter(Boolean).join(' · '),
      slowMo: !!clip.presetEffects.slowmo
    });
  }
  const windowMarkers = [
    ['action_start', clip.actionWindow?.startTick, clip.actionWindow?.startSec],
    ['action_end', clip.actionWindow?.endTick, clip.actionWindow?.endSec]
  ];
  const clipStartSec = clip.clipWindow?.startSec ?? clip.segments[0]?.startSec ?? null;
  const clipStartTick = clip.clipWindow?.startTick ?? clip.segments[0]?.startTick ?? null;
  for (const [type, tick, absoluteSec] of windowMarkers) {
    if (tick === null || tick === undefined) continue;
    let relSec = null;
    if (clip.segments.length) relSec = secondsToClipTime(clip.segments, tick);
    else if (clipStartTick !== null && clip.tickrate) relSec = (tick - clipStartTick) / clip.tickrate;
    if (relSec === null && absoluteSec !== null && clipStartSec !== null) relSec = absoluteSec - clipStartSec;
    if (relSec === null || relSec < 0) continue;
    events.push({
      type,
      clipTimeSec: round2(relSec),
      timeLabel: formatTimecode(relSec),
      tick,
      demoTimeSec: clip.tickrate ? round3(tick / clip.tickrate) : absoluteSec ?? null,
      label: type === 'action_start' ? 'Action window starts' : 'Action window ends',
      detail: '',
      slowMo: false
    });
  }
  events.sort((a, b) => {
    const at = a.clipTimeSec ?? Number.POSITIVE_INFINITY;
    const bt = b.clipTimeSec ?? Number.POSITIVE_INFINITY;
    if (at !== bt) return at - bt;
    const order = { action_start: 0, kill: 1, action_end: 2 };
    const ao = order[a.type] ?? 3;
    const bo = order[b.type] ?? 3;
    if (ao !== bo) return ao - bo;
    return cmpStr(a.label || '', b.label || '');
  });
  clip.timeline = events;

  const markers = [];
  if (clip.presetEffects.slowmo === true) {
    if (clip.kills.length) {
      for (const kill of clip.kills) {
        markers.push({
          clipTimeSec: kill.clipTimeSec,
          timeLabel: formatTimecode(kill.clipTimeSec),
          tick: kill.tick,
          demoTimeSec: kill.demoTimeSec,
          label: `Slow-mo look enabled in preset · kill ${kill.index}`,
          source: 'presetEffects.slowmo'
        });
      }
    } else {
      markers.push({ clipTimeSec: null, timeLabel: 'unknown', tick: null, demoTimeSec: null, label: 'Slow-mo look enabled in preset (kill timing not stored)', source: 'presetEffects.slowmo' });
    }
  }
  clip.slowMoMarkers = markers;
}

function buildEditNotes(clip) {
  const notes = [];
  notes.push(`Suggested placement: ${clip.actTitle || 'Unassigned'} (${clip.roleLabel || 'unknown role'}).`);

  const focus = [];
  if (clip.playerName || clip.playerSteamid) focus.push(`POV ${clip.playerName || clip.playerSteamid}`);
  if (clip.mainWeapon) focus.push(clip.mainWeapon);
  if (clip.killCount) focus.push(`${clip.killCount}K`);
  if (clip.tags.length) focus.push(clip.tags.slice(0, 4).join(', '));
  if (focus.length) notes.push(`Focus: ${focus.join(' · ')}.`);

  const timed = clip.kills.filter(k => k.clipTimeSec !== null);
  const first = clip.kills[0];
  const last = clip.kills[clip.kills.length - 1];
  if (!clip.kills.length) {
    notes.push('No kill timing stored — review the clip before cutting; verify the action by eye.');
  } else if (first.clipTimeSec !== null && first.clipTimeSec > 2.5) {
    notes.push(`First kill at ${formatTimecode(first.clipTimeSec)}; consider trimming the lead-in (keep ~1–1.5 s before the action).`);
  }
  if (last && last.clipTimeSec !== null && clip.durationSec !== null && clip.durationSec - last.clipTimeSec > 2.5) {
    const tail = round1(clip.durationSec - last.clipTimeSec);
    notes.push(`Last kill at ${formatTimecode(last.clipTimeSec)} leaves a ${tail}s tail; trim for pace if needed.`);
  }
  if (clip.durationSec !== null && clip.durationSec < 2.5) {
    notes.push('Short clip: mostly action; hold/freeze or pair with a nearby moment if pacing needs room.');
  }
  if (clip.presetEffects.slowmo === true) {
    notes.push('Slow-mo look is part of the recorded preset; use the kill timestamps for beat/audio sync.');
  } else if (clip.role === 'climax' || clip.fastMultikill || (clip.killCount >= 2 && timed.length)) {
    const key = last && last.clipTimeSec !== null ? last : timed[timed.length - 1];
    if (key && key.clipTimeSec !== null) notes.push(`Optional manual slow-mo accent at ${formatTimecode(key.clipTimeSec)} (preset has no slow-mo).`);
    else notes.push('Optional manual slow-mo accent on the key kill (timing not stored).');
  }
  if (clip.reviewFlags && clip.reviewFlags.length) {
    const summaries = clip.reviewFlags.map(flag => cleanText(flag?.summary, 240)).filter(Boolean);
    notes.push(`Review flag (local pool, not proof): ${summaries.length ? summaries.join('; ') : 'flagged engagement'}.`);
  }
  if (clip.cameraSummary) notes.push(`${clip.cameraSummary}.`);
  if (clip.fallbacks.length) notes.push(`Fallback: ${clip.fallbacks.join('; ')}.`);
  if (clip.warnings.length) notes.push(`Warnings: ${clip.warnings.join('; ')}.`);
  if (clip.duplicateFlags.length) notes.push(`Duplicate check: ${clip.duplicateFlags.map(f => f.message).join('; ')}.`);
  if (clip.overlapFlags.length) notes.push(`Overlap check: ${clip.overlapFlags.map(f => f.message).join('; ')}.`);
  if (clip.unknowns.length) notes.push(`Unknown/metadata gaps: ${clip.unknowns.join('; ')}.`);
  clip.editNotes = notes;
  const glanceParts = [
    clip.roleLabel || 'Clip',
    clip.killSummary,
    clip.durationLabel,
    clip.mainWeapon || null,
    clip.duplicateFlags.length ? 'duplicate flag' : null,
    clip.overlapFlags.length ? 'overlap flag' : null,
    clip.flagged ? 'review flag' : null,
    clip.warnings.length || clip.fallbacks.length ? 'warnings/fallback' : null
  ].filter(Boolean);
  clip.atGlance = glanceParts.join(' · ');
}

function groupClips(clips, keyFn, labelFn) {
  const map = new Map();
  for (const clip of clips) {
    const key = keyFn(clip);
    if (!map.has(key)) map.set(key, { key, label: labelFn(clip, key), clipIds: [], durationSec: 0, durationKnown: 0 });
    const group = map.get(key);
    group.clipIds.push(clip.id);
    if (clip.durationSec !== null) {
      group.durationSec += clip.durationSec;
      group.durationKnown++;
    }
  }
  return [...map.values()]
    .map(group => ({
      key: group.key,
      label: group.label,
      clipCount: group.clipIds.length,
      durationSec: round2(group.durationSec),
      durationLabel: formatDuration(group.durationSec),
      durationComplete: group.durationKnown === group.clipIds.length,
      clipIds: group.clipIds
    }))
    .sort((a, b) => b.clipCount - a.clipCount || b.durationSec - a.durationSec || cmpStr(a.key, b.key));
}

function buildEditorHandoff(inputClips, options = {}) {
  const opts = isObj(options) ? options : {};
  const rawList = Array.isArray(inputClips) ? inputClips : [];
  const clips = [];
  rawList.forEach((raw, index) => {
    if (!isObj(raw)) return;
    const clip = normalizeClip(raw, index);
    if (clip) clips.push(clip);
  });

  const { duplicates, overlaps } = detectDuplicateAndOverlap(clips);
  for (const clip of clips) {
    clip.role = classifyRole(clip);
    clip.roleLabel = ROLE_LABELS[clip.role];
    clip.act = clip.role;
    clip.actTitle = ROLE_LABELS[clip.role];
    clip.roleSignals = roleSignalsFor(clip);
    buildTimeline(clip);
  }
  for (const clip of clips) buildEditNotes(clip);

  const roleRank = role => {
    const idx = ROLE_ORDER.indexOf(role);
    return idx === -1 ? ROLE_ORDER.length : idx;
  };
  const sorted = [...clips].sort(
    (a, b) =>
      roleRank(a.role) - roleRank(b.role) ||
      (b.score ?? -1) - (a.score ?? -1) ||
      (b.killCount || 0) - (a.killCount || 0) ||
      cmpStr(a.id, b.id) ||
      a.sourceIndex - b.sourceIndex
  );
  sorted.forEach((clip, i) => {
    clip.suggestedOrder = i + 1;
  });

  const acts = ROLE_ORDER.filter(role => sorted.some(clip => clip.role === role)).map(role => {
    const list = sorted.filter(clip => clip.role === role);
    const durationSec = round2(list.reduce((sum, clip) => sum + (clip.durationSec || 0), 0));
    return {
      id: role,
      role,
      title: ROLE_LABELS[role],
      intent: ACT_INTENTS[role],
      clipCount: list.length,
      clipIds: list.map(clip => clip.id),
      durationSec,
      durationLabel: formatDuration(durationSec),
      durationComplete: list.every(clip => clip.durationSec !== null)
    };
  });

  const suggestedOrder = sorted.map(clip => clip.id);
  const groups = {
    byMatch: groupClips(
      sorted,
      clip => clip.demoId || clip.demoFile || 'unknown',
      clip => clip.demoFile || clip.demoId || 'Unknown match'
    ),
    byMap: groupClips(
      sorted,
      clip => clip.map || 'unknown',
      clip => clip.mapLabel || 'Unknown map'
    ),
    byPlayer: groupClips(
      sorted,
      clip => clip.playerSteamid || clip.playerName || 'unknown',
      clip => clip.playerName || clip.playerSteamid || 'Unknown player'
    ),
    byWeapon: groupClips(
      sorted,
      clip => clip.mainWeapon || 'unknown',
      clip => clip.mainWeapon || 'Unknown weapon'
    ),
    bySequence: groupClips(
      sorted,
      clip => `${clip.demoId || clip.demoFile || 'unknown'}|R${clip.round ?? '?'}|${clip.playerSteamid || clip.playerName || 'unknown'}`,
      clip =>
        `${clip.mapLabel} · ${clip.round !== null ? `R${clip.round}` : 'Round unknown'} · ${
          clip.playerName || clip.playerSteamid || 'player unknown'
        }`
    )
  };

  const knownDurations = sorted.filter(clip => clip.durationSec !== null);
  const totalDurationSec = round2(knownDurations.reduce((sum, clip) => sum + clip.durationSec, 0));
  const unknownDurationCount = sorted.length - knownDurations.length;
  const averageDurationSec = knownDurations.length ? round2(totalDurationSec / knownDurations.length) : null;
  const countBy = (items, keyFn) => {
    const m = new Map();
    for (const item of items) {
      const key = keyFn(item);
      m.set(key, (m.get(key) || 0) + 1);
    }
    return m;
  };
  const mapGroups = groups.byMap.map(group => ({
    map: group.key,
    label: group.label,
    count: group.clipCount,
    durationSec: group.durationSec,
    clipIds: group.clipIds
  }));
  const playerGroups = groups.byPlayer.map(group => ({
    steamid: sorted.find(c => c.id === group.clipIds[0])?.playerSteamid || null,
    name: group.label,
    count: group.clipCount,
    durationSec: group.durationSec,
    clipIds: group.clipIds
  }));
  const matches = groups.byMatch.map(group => {
    const sample = sorted.find(c => c.id === group.clipIds[0]);
    return {
      demoId: sample?.demoId || null,
      demoFile: sample?.demoFile || null,
      map: sample?.map || null,
      mapLabel: sample?.mapLabel || 'Unknown map',
      date: sample?.matchDate || null,
      count: group.clipCount,
      durationSec: group.durationSec,
      clipIds: group.clipIds
    };
  });
  const roleCounts = countBy(sorted, clip => clip.role);
  const roles = ROLE_ORDER.filter(role => roleCounts.has(role)).map(role => ({
    role,
    label: ROLE_LABELS[role],
    count: roleCounts.get(role),
    durationSec: round2(sorted.filter(c => c.role === role).reduce((sum, c) => sum + (c.durationSec || 0), 0))
  }));

  const warningCount = sorted.reduce((sum, c) => sum + c.warnings.length, 0);
  const fallbackCount = sorted.reduce((sum, c) => sum + c.fallbacks.length, 0);
  const unknownCount = sorted.reduce((sum, c) => sum + c.unknowns.length, 0);
  const slowMoCount = sorted.filter(c => c.presetEffects.slowmo === true).length;
  const fastCount = sorted.filter(c => c.fastMultikill).length;
  const pacingNotes = [];
  if (!sorted.length) pacingNotes.push('No recorded clips were provided.');
  if (sorted.length && sorted.length < 20) pacingNotes.push(`Batch has ${sorted.length} clip(s); a fragmovie batch usually has 20–50 for enough choices.`);
  if (totalDurationSec > 150) pacingNotes.push(`Stored clip runtime is ${formatDuration(totalDurationSec)}; trim lead-ins/tails or drop weaker clips for a tighter cut.`);
  if (unknownDurationCount) pacingNotes.push(`${unknownDurationCount} clip(s) have no stored duration; total runtime is partial.`);
  if (slowMoCount) pacingNotes.push(`${slowMoCount} clip(s) already have the slow-mo look baked into the recording preset.`);
  if (fastCount) pacingNotes.push(`${fastCount} clip(s) carry fast-multikill evidence; consider spacing them between slower beats.`);
  if (!pacingNotes.length) pacingNotes.push('Runtime data is complete; review acts and trim lead-ins/tails to taste.');

  const summary = {
    clipCount: sorted.length,
    totalDurationSec,
    durationLabel: formatDuration(totalDurationSec),
    durationKnownCount: knownDurations.length,
    durationUnknownCount: unknownDurationCount,
    averageDurationSec,
    maps: mapGroups,
    players: playerGroups,
    matches,
    roles,
    acts: acts.map(act => ({
      id: act.id,
      role: act.role,
      title: act.title,
      clipCount: act.clipCount,
      durationSec: act.durationSec,
      durationLabel: act.durationLabel,
      clipIds: act.clipIds
    })),
    warningCount,
    fallbackCount,
    unknownMetadataCount: unknownCount,
    duplicatePairCount: duplicates.length,
    overlapPairCount: overlaps.length,
    slowMoClipCount: slowMoCount
  };

  return {
    schema: SCHEMA,
    schemaVersion: SCHEMA_VERSION,
    generatedAt: normalizeGeneratedAt(opts.generatedAt),
    title: cleanText(opts.title, 160) || 'Editor handoff',
    summary,
    editPlan: {
      suggestedOrder,
      acts,
      groups,
      pacing: {
        totalDurationSec,
        durationLabel: formatDuration(totalDurationSec),
        durationUnknownCount: unknownDurationCount,
        averageDurationSec,
        slowMoClipCount: slowMoCount,
        fastMultikillCount: fastCount,
        notes: pacingNotes
      },
      duplicates,
      overlaps
    },
    clips: sorted
  };
}

// ---- Rendering ----

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeMarkdown(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\\/g, '\\\\')
    .replace(/([`*_{}\[\]|~])/g, '\\$1')
    .replace(/\r?\n/g, ' ');
}

function mdCode(value) {
  const text = String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r?\n/g, ' ');
  if (!text.includes('`')) return `\`${text}\``;
  const fence = text.includes('``') ? '````' : '``';
  return `${fence} ${text} ${fence}`;
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text = typeof value === 'string' ? value : String(value);
  // Neutralize spreadsheet formula injection for user-controlled strings, but leave plain numbers.
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function formatCompactValue(value) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) {
    if (!value.length) return '';
    if (value.every(v => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) {
      return value.map(String).join('; ');
    }
    return JSON.stringify(value);
  }
  if (isObj(value)) return Object.keys(value).length ? JSON.stringify(value) : '';
  return String(value);
}

function csvRowForClip(clip) {
  const killTimeline = clip.kills
    .map(
      k =>
        `${formatTimecode(k.clipTimeSec)}${k.tick !== null ? ` t${k.tick}` : ''} ${k.victim || 'unknown'} [${k.weapon || '?'}${
          k.headshot ? ' HS' : ''
        }${k.flags.length ? `; ${k.flags.join(',')}` : ''}]`
    )
    .join(' | ');
  return {
    id: clip.id,
    suggested_order: clip.suggestedOrder,
    role: clip.role,
    act: clip.actTitle,
    title: clip.title || '',
    candidate_id: clip.candidateId || '',
    file: clip.file || '',
    file_name: clip.fileName || '',
    suggested_name: clip.suggestedName || '',
    duration_sec: clip.durationSec ?? '',
    map: clip.map || '',
    map_label: clip.mapLabel || '',
    match_date: clip.matchDate || '',
    demo: clip.demoFile || '',
    demo_id: clip.demoId || '',
    player: clip.playerName || '',
    steamid: clip.playerSteamid || '',
    team: clip.team || '',
    round: clip.round ?? '',
    clip_start_tick: clip.tick ?? '',
    demo_time_sec: clip.demoTimeSec ?? '',
    confidence: clip.confidence || '',
    primary: clip.primary || '',
    lane: clip.lane || '',
    score: clip.score ?? '',
    tags: clip.tags.join(', '),
    weapons: clip.weapons.join(', '),
    main_weapon: clip.mainWeapon || '',
    kill_count: clip.killCountSource === 'unknown' ? '' : clip.killCount,
    kill_summary: clip.killSummary,
    kill_timeline: killTimeline,
    reasons: clip.reasons.join(' | '),
    evidence: formatCompactValue(clip.evidence),
    review_flags: (clip.reviewFlags || []).map(flag => cleanText(flag?.summary, 240) || '').filter(Boolean).join(' | '),
    facets: formatCompactValue(clip.facets),
    score_breakdown: formatCompactValue(clip.scoreBreakdown),
    preset_id: clip.presetId || '',
    preset_version: clip.presetVersion ?? '',
    preset_effects: formatCompactValue(clip.presetEffects),
    preset_camera: formatCompactValue(clip.presetCamera),
    look_summary: clip.lookSummary,
    camera_summary: clip.cameraSummary || '',
    warnings: clip.warnings.join(' | '),
    fallbacks: clip.fallbacks.join(' | '),
    duplicate_flags: clip.duplicateFlags.map(f => f.message).join(' | '),
    overlap_flags: clip.overlapFlags.map(f => f.message).join(' | '),
    edit_notes: clip.editNotes.join(' | '),
    unknowns: clip.unknowns.join(' | '),
    at_a_glance: clip.atGlance
  };
}

function renderClipsCsv(model) {
  const lines = [CSV_COLUMNS.map(csvCell).join(',')];
  for (const clip of model.clips) {
    const row = csvRowForClip(clip);
    lines.push(CSV_COLUMNS.map(column => csvCell(row[column])).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

function renderHandoffJson(model) {
  return `${JSON.stringify(model, null, 2)}\n`;
}

function markdownClipCard(clip) {
  const lines = [];
  lines.push(`### ${String(clip.suggestedOrder).padStart(2, '0')} · ${escapeMarkdown(clip.label)} — ${escapeMarkdown(clip.roleLabel)}`);
  lines.push('');
  lines.push(`**At a glance:** ${escapeMarkdown(clip.atGlance)}`);
  lines.push('');
  lines.push(`- **File:** ${mdCode(clip.file || 'not stored')}`);
  if (clip.suggestedName && clip.suggestedName !== clip.fileName) {
    lines.push(`- **Suggested timeline name:** ${mdCode(clip.suggestedName)}`);
  }
  lines.push(`- **Duration:** ${escapeMarkdown(clip.durationLabel)}`);
  lines.push(
    `- **Player / team:** ${escapeMarkdown(clip.playerName || 'Unknown player')}${
      clip.playerSteamid ? ` (${mdCode(clip.playerSteamid)})` : ''
    }${clip.team ? ` · ${escapeMarkdown(clip.team)}` : ''}`
  );
  lines.push(
    `- **Match:** ${escapeMarkdown(clip.mapLabel)}${
      clip.map ? ` (${mdCode(clip.map)})` : ''
    } · ${escapeMarkdown(clip.matchDate || 'Unknown date')}${
      clip.demoFile ? ` · ${mdCode(clip.demoFile)}` : clip.demoId ? ` · ${mdCode(clip.demoId)}` : ''
    }`
  );
  lines.push(
    `- **Round / tick / demo time:** ${clip.round !== null ? `R${clip.round}` : 'unknown'} · ${
      clip.tick !== null ? `tick ${clip.tick}` : 'tick unknown'
    } · ${clip.demoTimeSec !== null ? `${formatTimecode(clip.demoTimeSec)} (${clip.demoTimeSec}s)` : 'unknown'}`
  );
  lines.push(
    `- **Selection:** score ${clip.score ?? 'unknown'} · confidence ${escapeMarkdown(clip.confidence || 'unknown')} · lane ${escapeMarkdown(
      clip.lane || 'unknown'
    )}${clip.laneSource ? ` (${escapeMarkdown(clip.laneSource)})` : ''}${
      clip.primary ? ` · type ${mdCode(clip.primary)}` : ''
    }${clip.candidateId ? ` · candidate ${mdCode(clip.candidateId)}` : ''}`
  );
  lines.push(`- **Tags:** ${clip.tags.length ? clip.tags.map(escapeMarkdown).join(', ') : 'none stored'}`);
  lines.push(`- **Weapons / kills:** ${escapeMarkdown(clip.killSummary)}${clip.weapons.length ? ` · ${escapeMarkdown(clip.weapons.join(', '))}` : ''}`);
  lines.push(`- **Reasons:** ${clip.reasons.length ? clip.reasons.map(escapeMarkdown).join('; ') : 'not stored'}`);
  if (clip.roleSignals.length) lines.push(`- **Role signals:** ${clip.roleSignals.map(escapeMarkdown).join(', ')}`);
  lines.push(`- **Look:** ${escapeMarkdown(clip.lookSummary)}`);
  if (clip.cameraSummary) lines.push(`- **Camera:** ${escapeMarkdown(clip.cameraSummary)}`);
  lines.push(`- **Warnings:** ${clip.warnings.length ? clip.warnings.map(escapeMarkdown).join('; ') : 'none stored'}`);
  lines.push(`- **Fallbacks:** ${clip.fallbacks.length ? clip.fallbacks.map(escapeMarkdown).join('; ') : 'none stored'}`);
  lines.push(
    `- **Duplicate flags:** ${clip.duplicateFlags.length ? clip.duplicateFlags.map(f => escapeMarkdown(f.message)).join('; ') : 'none'}`
  );
  lines.push(
    `- **Overlap flags:** ${clip.overlapFlags.length ? clip.overlapFlags.map(f => escapeMarkdown(f.message)).join('; ') : 'none'}`
  );
  lines.push(`- **Unknowns:** ${clip.unknowns.length ? clip.unknowns.map(escapeMarkdown).join('; ') : 'none'}`);
  lines.push('');
  lines.push('**Kill / action timeline**');
  lines.push('');
  if (clip.timeline.length) {
    lines.push('| Clip time | Demo time | Tick | Event | Detail | Slow-mo |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const event of clip.timeline) {
      const slow = event.slowMo ? 'slow-mo look' : event.type === 'kill' ? '—' : '';
      lines.push(
        `| ${escapeMarkdown(event.timeLabel)} | ${
          event.demoTimeSec !== null && event.demoTimeSec !== undefined ? `${event.demoTimeSec}s` : 'unknown'
        } | ${event.tick ?? 'unknown'} | ${escapeMarkdown(event.label)} | ${escapeMarkdown(event.detail || '—')} | ${escapeMarkdown(
          slow
        )} |`
      );
    }
  } else {
    lines.push('No kill or action timing stored.');
  }
  if (clip.slowMoMarkers.length) {
    lines.push('');
    lines.push(
      `**Slow-mo markers:** ${clip.slowMoMarkers
        .map(marker => `${escapeMarkdown(marker.timeLabel)} ${escapeMarkdown(marker.label)}`)
        .join('; ')}`
    );
  }
  lines.push('');
  lines.push('**Edit notes**');
  lines.push('');
  for (const note of clip.editNotes) lines.push(`- ${escapeMarkdown(note)}`);
  lines.push('');
  return lines;
}

function renderEditSheetMarkdown(model) {
  const m = model;
  const s = m.summary;
  const lines = [];
  lines.push(`# ${escapeMarkdown(m.title || 'Editor handoff')}`);
  lines.push('');
  lines.push(`Schema ${m.schema} v${m.schemaVersion}${m.generatedAt ? ` · ${escapeMarkdown(m.generatedAt)}` : ''}`);
  lines.push('');
  lines.push('## Executive overview');
  lines.push('');
  lines.push(`- **Clips:** ${s.clipCount}`);
  lines.push(
    `- **Total stored runtime:** ${s.durationLabel}${s.durationUnknownCount ? ` (${s.durationUnknownCount} clip(s) missing duration)` : ''}`
  );
  lines.push(`- **Average clip length:** ${s.averageDurationSec !== null ? `${s.averageDurationSec}s` : 'unknown'}`);
  lines.push(`- **Maps:** ${s.maps.map(group => `${escapeMarkdown(group.label)} (${group.count})`).join(', ') || 'none'}`);
  lines.push(`- **Players:** ${s.players.map(group => `${escapeMarkdown(group.name)} (${group.count})`).join(', ') || 'none'}`);
  lines.push(
    `- **Matches:** ${s.matches
      .map(group => `${escapeMarkdown(group.demoFile || group.demoId || 'unknown')}${group.date ? ` ${group.date}` : ''} (${group.count})`)
      .join(', ') || 'none'}`
  );
  lines.push(`- **Suggested acts:** ${s.acts.map(act => `${escapeMarkdown(act.title)} (${act.clipCount} · ${act.durationLabel})`).join(' → ') || 'none'}`);
  lines.push(
    `- **Quality flags:** ${s.warningCount} warning(s), ${s.fallbackCount} fallback(s), ${s.duplicatePairCount} duplicate pair(s), ${s.overlapPairCount} overlap/near pair(s), ${s.unknownMetadataCount} unknown field(s)`
  );
  lines.push('');
  lines.push('## Suggested edit plan');
  lines.push('');
  lines.push('### Acts');
  lines.push('');
  if (m.editPlan.acts.length) {
    lines.push('| Act | Clips | Runtime | Intent |');
    lines.push('| --- | --- | --- | --- |');
    for (const act of m.editPlan.acts) {
      lines.push(
        `| ${escapeMarkdown(act.title)} | ${act.clipCount} | ${escapeMarkdown(act.durationLabel)}${act.durationComplete ? '' : ' (partial)'} | ${escapeMarkdown(
          act.intent
        )} |`
      );
    }
  } else {
    lines.push('No clips to sequence.');
  }
  lines.push('');
  lines.push('### Suggested cut order');
  lines.push('');
  if (m.clips.length) {
    for (const clip of m.clips) {
      lines.push(
        `${clip.suggestedOrder}. **${escapeMarkdown(clip.label)}** — ${escapeMarkdown(clip.roleLabel)} · ${escapeMarkdown(
          clip.killSummary
        )} · ${escapeMarkdown(clip.durationLabel)}${clip.map ? ` · ${escapeMarkdown(clip.mapLabel)}` : ''}${
          clip.playerName ? ` · ${escapeMarkdown(clip.playerName)}` : ''
        }`
      );
    }
  } else {
    lines.push('No recorded clips.');
  }
  lines.push('');
  lines.push('### Pacing notes');
  lines.push('');
  for (const note of m.editPlan.pacing.notes) lines.push(`- ${escapeMarkdown(note)}`);
  lines.push('');
  lines.push('### Groups');
  lines.push('');
  const groupSections = [
    ['By match', m.editPlan.groups.byMatch],
    ['By map', m.editPlan.groups.byMap],
    ['By player', m.editPlan.groups.byPlayer],
    ['By weapon', m.editPlan.groups.byWeapon],
    ['By sequence context (match · round · player)', m.editPlan.groups.bySequence]
  ];
  for (const [heading, groups] of groupSections) {
    lines.push(`#### ${escapeMarkdown(heading)}`);
    lines.push('');
    if (!groups.length) {
      lines.push('- None');
    } else {
      for (const group of groups) {
        lines.push(`- **${escapeMarkdown(group.label)}** (${group.clipCount} · ${escapeMarkdown(group.durationLabel)}): ${group.clipIds.map(mdCode).join(', ')}`);
      }
    }
    lines.push('');
  }
  lines.push('### Duplicates and overlaps');
  lines.push('');
  if (!m.editPlan.duplicates.length && !m.editPlan.overlaps.length) {
    lines.push('No duplicate or overlap flags detected from the stored metadata.');
  } else {
    for (const item of m.editPlan.duplicates) {
      lines.push(`- **Duplicate:** ${escapeMarkdown(item.message)} — ${item.clipIds.map(mdCode).join(' / ')}`);
    }
    for (const item of m.editPlan.overlaps) {
      lines.push(`- **Overlap/near:** ${escapeMarkdown(item.message)} — ${item.clipIds.map(mdCode).join(' / ')}`);
    }
  }
  lines.push('');
  lines.push('## Clip cards');
  lines.push('');
  for (const clip of m.clips) lines.push(...markdownClipCard(clip));
  return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}

function htmlList(items, emptyText = 'None') {
  if (!items || !items.length) return `<span class="muted">${escapeHtml(emptyText)}</span>`;
  return `<ul>${items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
}

function htmlTags(tags) {
  if (!tags || !tags.length) return '<span class="muted">none stored</span>';
  return tags.map(tag => `<span class="chip">${escapeHtml(tag)}</span>`).join('');
}

function htmlClipCard(clip) {
  const timelineRows = clip.timeline.length
    ? clip.timeline
        .map(
          event => `<tr>
            <td class="mono">${escapeHtml(event.timeLabel)}</td>
            <td class="mono">${escapeHtml(event.demoTimeSec !== null && event.demoTimeSec !== undefined ? `${event.demoTimeSec}s` : 'unknown')}</td>
            <td class="mono">${escapeHtml(event.tick ?? 'unknown')}</td>
            <td>${escapeHtml(event.label)}</td>
            <td>${escapeHtml(event.detail || '—')}</td>
            <td>${escapeHtml(event.slowMo ? 'slow-mo look' : event.type === 'kill' ? '—' : '')}</td>
          </tr>`
        )
        .join('')
    : '<tr><td colspan="6" class="muted">No kill or action timing stored.</td></tr>';
  const flags = item => (item.length ? item.map(flag => escapeHtml(flag.message || flag)).join('; ') : 'none');
  return `<article class="clip" id="clip-${escapeHtml(clip.id)}">
    <header>
      <span class="order">${String(clip.suggestedOrder).padStart(2, '0')}</span>
      <div>
        <h3>${escapeHtml(clip.label)}</h3>
        <p class="glance">${escapeHtml(clip.atGlance)}</p>
      </div>
      <span class="role role-${escapeHtml(clip.role)}">${escapeHtml(clip.roleLabel)}</span>
    </header>
    <div class="grid">
      <dl>
        <dt>File</dt><dd class="mono">${escapeHtml(clip.file || 'not stored')}</dd>
        <dt>Suggested timeline name</dt><dd class="mono">${escapeHtml(clip.suggestedName || '—')}</dd>
        <dt>Duration</dt><dd>${escapeHtml(clip.durationLabel)}</dd>
        <dt>Player / team</dt><dd>${escapeHtml(clip.playerName || 'Unknown player')}${clip.playerSteamid ? ` <span class="mono">(${escapeHtml(clip.playerSteamid)})</span>` : ''}${clip.team ? ` · ${escapeHtml(clip.team)}` : ''}</dd>
        <dt>Match</dt><dd>${escapeHtml(clip.mapLabel)}${clip.map ? ` <span class="mono">(${escapeHtml(clip.map)})</span>` : ''} · ${escapeHtml(clip.matchDate || 'Unknown date')}${clip.demoFile ? ` · <span class="mono">${escapeHtml(clip.demoFile)}</span>` : ''}</dd>
        <dt>Round / tick / demo time</dt><dd>${clip.round !== null ? `R${clip.round}` : 'unknown'} · ${clip.tick !== null ? `tick ${clip.tick}` : 'tick unknown'} · ${clip.demoTimeSec !== null ? `${escapeHtml(formatTimecode(clip.demoTimeSec))} (${escapeHtml(clip.demoTimeSec)}s)` : 'unknown'}</dd>
        <dt>Selection</dt><dd>score ${escapeHtml(clip.score ?? 'unknown')} · confidence ${escapeHtml(clip.confidence || 'unknown')} · lane ${escapeHtml(clip.lane || 'unknown')}${clip.primary ? ` · type ${escapeHtml(clip.primary)}` : ''}${clip.candidateId ? ` · candidate <span class="mono">${escapeHtml(clip.candidateId)}</span>` : ''}</dd>
        <dt>Tags</dt><dd>${htmlTags(clip.tags)}</dd>
        <dt>Weapons / kills</dt><dd>${escapeHtml(clip.killSummary)}${clip.weapons.length ? ` · ${escapeHtml(clip.weapons.join(', '))}` : ''}</dd>
        <dt>Reasons</dt><dd>${htmlList(clip.reasons, 'not stored')}</dd>
        <dt>Look</dt><dd>${escapeHtml(clip.lookSummary)}</dd>
        <dt>Camera</dt><dd>${escapeHtml(clip.cameraSummary || 'POV / no camera metadata stored')}</dd>
        <dt>Warnings</dt><dd>${escapeHtml(flags(clip.warnings))}</dd>
        <dt>Fallbacks</dt><dd>${escapeHtml(flags(clip.fallbacks))}</dd>
        <dt>Duplicate flags</dt><dd>${escapeHtml(flags(clip.duplicateFlags))}</dd>
        <dt>Overlap flags</dt><dd>${escapeHtml(flags(clip.overlapFlags))}</dd>
        <dt>Unknowns</dt><dd>${escapeHtml(flags(clip.unknowns))}</dd>
      </dl>
      <div class="timeline">
        <h4>Kill / action timeline</h4>
        <table>
          <thead><tr><th>Clip time</th><th>Demo time</th><th>Tick</th><th>Event</th><th>Detail</th><th>Slow-mo</th></tr></thead>
          <tbody>${timelineRows}</tbody>
        </table>
        ${clip.slowMoMarkers.length ? `<p class="markers"><strong>Slow-mo markers:</strong> ${clip.slowMoMarkers.map(marker => `${escapeHtml(marker.timeLabel)} ${escapeHtml(marker.label)}`).join('; ')}</p>` : ''}
        <h4>Edit notes</h4>
        ${htmlList(clip.editNotes)}
      </div>
    </div>
  </article>`;
}

function renderEditSheetHtml(model) {
  const m = model;
  const s = m.summary;
  const acts = m.editPlan.acts.length
    ? m.editPlan.acts
        .map(
          act => `<tr><td>${escapeHtml(act.title)}</td><td>${act.clipCount}</td><td>${escapeHtml(act.durationLabel)}${act.durationComplete ? '' : ' (partial)'}</td><td>${escapeHtml(act.intent)}</td></tr>`
        )
        .join('')
    : '<tr><td colspan="4" class="muted">No clips to sequence.</td></tr>';
  const order = m.clips.length
    ? `<ol class="cut-order">${m.clips
        .map(
          clip =>
            `<li><a href="#clip-${escapeHtml(clip.id)}">${escapeHtml(clip.label)}</a> — ${escapeHtml(clip.roleLabel)} · ${escapeHtml(
              clip.killSummary
            )} · ${escapeHtml(clip.durationLabel)}${clip.map ? ` · ${escapeHtml(clip.mapLabel)}` : ''}${clip.playerName ? ` · ${escapeHtml(clip.playerName)}` : ''}</li>`
        )
        .join('')}</ol>`
    : '<p class="muted">No recorded clips.</p>';
  const groupSection = (title, groups) => `<h3>${escapeHtml(title)}</h3>${
    groups.length
      ? `<ul class="groups">${groups
          .map(
            group =>
              `<li><strong>${escapeHtml(group.label)}</strong> (${group.clipCount} · ${escapeHtml(group.durationLabel)}): ${group.clipIds
                .map(id => `<a href="#clip-${escapeHtml(id)}" class="mono">${escapeHtml(id)}</a>`)
                .join(', ')}</li>`
          )
          .join('')}</ul>`
      : '<p class="muted">None</p>'
  }`;
  const flagRows = [
    ...m.editPlan.duplicates.map(item => `<li><strong>Duplicate:</strong> ${escapeHtml(item.message)} — ${item.clipIds.map(id => `<span class="mono">${escapeHtml(id)}</span>`).join(' / ')}</li>`),
    ...m.editPlan.overlaps.map(item => `<li><strong>Overlap/near:</strong> ${escapeHtml(item.message)} — ${item.clipIds.map(id => `<span class="mono">${escapeHtml(id)}</span>`).join(' / ')}</li>`)
  ];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escapeHtml(m.title || 'Editor handoff')}</title>
<style>
:root { color-scheme: dark; --bg:#0b0f17; --panel:#121826; --line:#26314a; --text:#e6edf7; --muted:#8b98ad; --accent:#5aa9ff; --warn:#ffb454; --bad:#ff6b7a; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.5 system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
main { max-width: 1280px; margin: 0 auto; padding: 28px 20px 60px; }
h1 { margin: 0 0 4px; font-size: 28px; } h2 { margin: 34px 0 12px; font-size: 22px; border-bottom: 1px solid var(--line); padding-bottom: 8px; }
h3 { margin: 22px 0 8px; font-size: 16px; } h4 { margin: 14px 0 6px; font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
.sub { color: var(--muted); margin: 0 0 18px; }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin: 12px 0; }
.stat { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
.stat b { display: block; font-size: 20px; } .stat span { color: var(--muted); font-size: 12px; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
th { color: var(--muted); font-weight: 600; font-size: 12px; }
a { color: var(--accent); text-decoration: none; } a:hover { text-decoration: underline; }
.mono { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; overflow-wrap: anywhere; }
.muted { color: var(--muted); }
.chip { display: inline-block; border: 1px solid var(--line); border-radius: 999px; padding: 1px 8px; margin: 0 4px 4px 0; font-size: 12px; }
.clip { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; margin: 14px 0; }
.clip header { display: flex; gap: 12px; align-items: flex-start; justify-content: space-between; }
.clip h3 { margin: 0; } .glance { margin: 2px 0 0; color: var(--muted); }
.order { font-weight: 700; font-size: 18px; color: var(--accent); min-width: 32px; }
.role { border-radius: 999px; padding: 2px 9px; border: 1px solid var(--line); font-size: 12px; white-space: nowrap; }
.role-climax { border-color:#ffb454; color:#ffcf8a; } .role-chaos { border-color:#ff6b7a; color:#ffb3ba; } .role-wildcard { color:var(--muted); }
.grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); gap: 18px; margin-top: 10px; }
dl { display: grid; grid-template-columns: minmax(120px, 160px) minmax(0, 1fr); gap: 4px 12px; margin: 0; }
dt { color: var(--muted); font-size: 12px; } dd { margin: 0; overflow-wrap: anywhere; }
ul { margin: 4px 0; padding-left: 18px; }
.cut-order li { margin: 3px 0; }
.groups li { margin: 3px 0; }
.markers { color: var(--warn); }
@media (max-width: 900px) { .grid { grid-template-columns: 1fr; } dl { grid-template-columns: 1fr; } }
@media print { :root { color-scheme: light; --bg:#fff; --panel:#fff; --line:#ccc; --text:#111; --muted:#555; --accent:#0645ad; } body { background:#fff; } main { max-width: none; padding: 0; } .clip { break-inside: avoid; } }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(m.title || 'Editor handoff')}</h1>
  <p class="sub">Schema ${escapeHtml(m.schema)} v${escapeHtml(m.schemaVersion)}${m.generatedAt ? ` · ${escapeHtml(m.generatedAt)}` : ''}</p>

  <h2>Executive overview</h2>
  <div class="stats">
    <div class="stat"><b>${escapeHtml(s.clipCount)}</b><span>clips</span></div>
    <div class="stat"><b>${escapeHtml(s.durationLabel)}</b><span>stored runtime${s.durationUnknownCount ? ` (${s.durationUnknownCount} unknown)` : ''}</span></div>
    <div class="stat"><b>${escapeHtml(s.averageDurationSec !== null ? `${s.averageDurationSec}s` : 'unknown')}</b><span>average clip</span></div>
    <div class="stat"><b>${escapeHtml(s.maps.length)}</b><span>maps</span></div>
    <div class="stat"><b>${escapeHtml(s.players.length)}</b><span>players</span></div>
    <div class="stat"><b>${escapeHtml(s.matches.length)}</b><span>matches</span></div>
  </div>
  <ul>
    <li><strong>Maps:</strong> ${escapeHtml(s.maps.map(group => `${group.label} (${group.count})`).join(', ') || 'none')}</li>
    <li><strong>Players:</strong> ${escapeHtml(s.players.map(group => `${group.name} (${group.count})`).join(', ') || 'none')}</li>
    <li><strong>Matches:</strong> ${escapeHtml(s.matches.map(group => `${group.demoFile || group.demoId || 'unknown'}${group.date ? ` ${group.date}` : ''} (${group.count})`).join(', ') || 'none')}</li>
    <li><strong>Suggested acts:</strong> ${escapeHtml(s.acts.map(act => `${act.title} (${act.clipCount} · ${act.durationLabel})`).join(' → ') || 'none')}</li>
    <li><strong>Quality flags:</strong> ${escapeHtml(s.warningCount)} warning(s), ${escapeHtml(s.fallbackCount)} fallback(s), ${escapeHtml(s.duplicatePairCount)} duplicate pair(s), ${escapeHtml(s.overlapPairCount)} overlap/near pair(s), ${escapeHtml(s.unknownMetadataCount)} unknown field(s)</li>
  </ul>

  <h2>Suggested edit plan</h2>
  <h3>Acts</h3>
  <table><thead><tr><th>Act</th><th>Clips</th><th>Runtime</th><th>Intent</th></tr></thead><tbody>${acts}</tbody></table>
  <h3>Suggested cut order</h3>
  ${order}
  <h3>Pacing notes</h3>
  ${htmlList(m.editPlan.pacing.notes)}
  <h3>Groups</h3>
  ${groupSection('By match', m.editPlan.groups.byMatch)}
  ${groupSection('By map', m.editPlan.groups.byMap)}
  ${groupSection('By player', m.editPlan.groups.byPlayer)}
  ${groupSection('By weapon', m.editPlan.groups.byWeapon)}
  ${groupSection('By sequence context (match · round · player)', m.editPlan.groups.bySequence)}
  <h3>Duplicates and overlaps</h3>
  ${flagRows.length ? `<ul>${flagRows.join('')}</ul>` : '<p class="muted">No duplicate or overlap flags detected from the stored metadata.</p>'}

  <h2>Clip cards</h2>
  ${m.clips.map(htmlClipCard).join('\n')}
</main>
</body>
</html>
`;
}

module.exports = {
  SCHEMA,
  SCHEMA_VERSION,
  DEFAULT_TICKRATE,
  RECORDER_LEAD_IN_SEC,
  MAP_LABELS,
  ROLE_ORDER,
  ROLE_LABELS,
  ACT_INTENTS,
  CSV_COLUMNS,
  buildEditorHandoff,
  renderEditSheetMarkdown,
  renderEditSheetHtml,
  renderClipsCsv,
  renderHandoffJson,
  escapeHtml,
  escapeMarkdown,
  csvCell,
  formatDuration,
  formatTimecode,
  mapLabel
};
