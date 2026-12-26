/* global $, state, Scene, MAPS, h, icon, ICONS, artImg, mapEmblem, mapName, select, pickMap, pickSvg, PICK_ICONS, renderContent, row, save, autoScale, api */
'use strict';

// Themes and theme gallery (extracted from app.js; loaded after it): theme definitions, colors,
// backdrop selection, taskbar icon, cached-theme restore, plus the Theme page gallery/display card.
// Keeps the legacy global names used by app.js shell, feature modules, perf.js and scripts.

// ---------- Themes ----------
// base: background (all surfaces and lines are derived from it in styles.css), accent: buttons, active
// tab, rating and charts; data: selection and data highlights when they should differ from the accent.
// The backdrop (scene.js) moves with scrolling: map themes show a screenshot of the map from the CS2
// install (Settings lets you pick the angle), team themes the team's logo as a neon sign over a pattern
// (both read from CS2's files by lib/themeArt.js), the others just the pattern.
const THEMES = [
  { id: 'demolab', group: 'DemoLab', name: 'DemoLab', base: '#0b0f13', accent: '#2fd8a4', pattern: 'dots' },
  { id: 'classic', group: 'DemoLab', name: 'Classic', base: '#0a0e16', accent: '#ff9d2e', data: '#4f8dff', pattern: 'grid' },
  { id: 'midnight', group: 'DemoLab', name: 'Midnight', base: '#0c0b16', accent: '#9d8bff', pattern: 'tri' },
  { id: 'graphite', group: 'DemoLab', name: 'Graphite', base: '#0e0f11', accent: '#d9dee5', pattern: 'diag' },
  // Teams: HLTV's top 15 (October 2026) first, then the other teams CS2 has a logo for.
  { id: 'spirit', group: 'Teams', name: 'Team Spirit', logo: 'spir', base: '#0a0a0b', accent: '#f2f2f2', data: '#a7b0bd', pattern: 'tri' },
  { id: 'vitality', group: 'Teams', name: 'Vitality', logo: 'vita', base: '#0b0a05', accent: '#ffe500', pattern: 'hex' },
  { id: 'mouz', group: 'Teams', name: 'MOUZ', logo: 'mouz', base: '#0f0a0c', accent: '#ff3352', pattern: 'dots' },
  { id: 'furia', group: 'Teams', name: 'FURIA', logo: 'furi', base: '#0b0b0b', accent: '#f0f0f0', data: '#9aa4b1', pattern: 'diag' },
  { id: 'falcons', group: 'Teams', name: 'Team Falcons', logo: 'fal', base: '#07100b', accent: '#00c46a', pattern: 'hex' },
  { id: 'aurora', group: 'Teams', name: 'Aurora', logo: 'aura', base: '#06100f', accent: '#2ed3c4', pattern: 'tri' },
  { id: 'legacy', group: 'Teams', name: 'Legacy', logo: 'lgcy', base: '#0f0c05', accent: '#f5c021', pattern: 'hex' },
  { id: 'g2', group: 'Teams', name: 'G2 Esports', logo: 'g2', base: '#0b0b0c', accent: '#ff2b2b', data: '#ececec', pattern: 'grid' },
  { id: 'fut', group: 'Teams', name: 'FUT Esports', logo: 'fut', base: '#0f0909', accent: '#ef2b36', pattern: 'grid' },
  { id: 'navi', group: 'Teams', name: 'NAVI', logo: 'navi', base: '#080b11', accent: '#fff200', pattern: 'diag' },
  { id: 'parivision', group: 'Teams', name: 'PARIVISION', logo: 'pari', base: '#06100e', accent: '#14e0c4', pattern: 'diag' },
  { id: 'mibr', group: 'Teams', name: 'MIBR', logo: 'mibr', base: '#0b0c0e', accent: '#e9edf2', data: '#8fa3b8', pattern: 'hex' },
  { id: 'betboom', group: 'Teams', name: 'BetBoom', logo: 'bb', base: '#100709', accent: '#ff2d4b', pattern: 'diag' },
  { id: 'astralis', group: 'Teams', name: 'Astralis', logo: 'astr', base: '#0a0d18', accent: '#ff2d3c', pattern: 'tri' },
  { id: 'faze', group: 'Teams', name: 'FaZe Clan', logo: 'faze', base: '#0e0a0a', accent: '#e8392c', pattern: 'tri' },
  { id: 'mongolz', group: 'Teams', name: 'The MongolZ', logo: 'mngz', base: '#100c06', accent: '#f2b53a', pattern: 'hex' },
  { id: 'liquid', group: 'Teams', name: 'Team Liquid', logo: 'liq', base: '#08101c', accent: '#3fa0ff', pattern: 'diag' },
  { id: 'pain', group: 'Teams', name: 'paiN Gaming', logo: 'pain', base: '#0f0909', accent: '#ff2e3a', pattern: 'grid' },
  { id: '3dmax', group: 'Teams', name: '3DMAX', logo: '3dm', base: '#0f0809', accent: '#ff2e4d', pattern: 'diag' },
  { id: 'vp', group: 'Teams', name: 'Virtus.pro', logo: 'vp', base: '#100a06', accent: '#ff7a21', pattern: 'dots' },
  { id: 'heroic', group: 'Teams', name: 'HEROIC', logo: 'hero', base: '#0e0809', accent: '#ff3b4e', pattern: 'tri' },
  { id: 'nip', group: 'Teams', name: 'NiP', logo: 'nip', base: '#0a0d06', accent: '#c8f000', pattern: 'hex' },
  { id: 'fnatic', group: 'Teams', name: 'Fnatic', logo: 'fntc', base: '#0d0906', accent: '#ff5900', pattern: 'grid' },
  { id: 'ence', group: 'Teams', name: 'ENCE', logo: 'ence', base: '#0a0d16', accent: '#f7a428', pattern: 'dots' },
  { id: 'cloud9', group: 'Teams', name: 'Cloud9', logo: 'c9', base: '#071017', accent: '#19b5ff', pattern: 'dots' },
  { id: 'eternalfire', group: 'Teams', name: 'Eternal Fire', logo: 'eter', base: '#100b07', accent: '#ff7a1a', pattern: 'hex' },
  { id: 'tyloo', group: 'Teams', name: 'TYLOO', logo: 'tyl', base: '#100707', accent: '#e8262d', pattern: 'grid' },
  { id: 'dust2', group: 'Maps', name: 'Dust II', map: 'de_dust2', base: '#120f0a', accent: '#e6b872' },
  { id: 'mirage', group: 'Maps', name: 'Mirage', map: 'de_mirage', base: '#110e0b', accent: '#eda35c' },
  { id: 'inferno', group: 'Maps', name: 'Inferno', map: 'de_inferno', base: '#130c0a', accent: '#ec7546' },
  { id: 'nuke', group: 'Maps', name: 'Nuke', map: 'de_nuke', base: '#0a0f15', accent: '#ffd23f', data: '#5aa9e6' },
  { id: 'ancient', group: 'Maps', name: 'Ancient', map: 'de_ancient', base: '#09100c', accent: '#8fcf6a' },
  { id: 'anubis', group: 'Maps', name: 'Anubis', map: 'de_anubis', base: '#0c0f10', accent: '#e9c25a', data: '#3cc3bd' },
  { id: 'overpass', group: 'Maps', name: 'Overpass', map: 'de_overpass', base: '#0a0f10', accent: '#6cc4cc' },
  { id: 'vertigo', group: 'Maps', name: 'Vertigo', map: 'de_vertigo', base: '#0a0e14', accent: '#8ec5ff' },
  { id: 'train', group: 'Maps', name: 'Train', map: 'de_train', base: '#0d0e10', accent: '#e2683b', data: '#b8c0cc' },
  { id: 'cache', group: 'Maps', name: 'Cache', map: 'de_cache', base: '#0b0f0b', accent: '#b5d65a' },
  { id: 'office', group: 'Maps', name: 'Office', map: 'cs_office', base: '#0b0e12', accent: '#bfe3ff' },
  { id: 'italy', group: 'Maps', name: 'Italy', map: 'cs_italy', base: '#120d0a', accent: '#e9895a' }
];
// Names for the other logos CS2 ships, for the custom theme (codes without a name show in capitals).
const TEAM_NAMES = {
  ...Object.fromEntries(THEMES.filter(t => t.logo).map(t => [t.logo, t.name])),
  big: 'BIG',
  gl: 'GamerLegion',
  imp: 'Imperial',
  lynn: 'Lynn Vision',
  b8: 'B8',
  cplx: 'Complexity',
  og: 'OG',
  saw: 'SAW',
  mont: 'Monte',
  wcrd: 'Wildcard',
  fq: 'FlyQuest',
  gamb: 'Gambit',
  sk: 'SK Gaming',
  koi: 'KOI',
  m80: 'M80',
  nrg: 'NRG',
  optc: 'OpTic',
  ren: 'Renegades',
  spr: 'Sprout',
  thv: '100 Thieves',
  tsm: 'TSM',
  vega: 'Vega Squadron',
  evl: 'Evil Geniuses',
  clg: 'CLG',
  dig: 'Dignitas',
  nv: 'EnVyUs',
  hlr: 'HellRaisers',
  col: 'compLexity',
  god: 'GODSENT',
  nor: 'North',
  ad: 'Astana Dragons',
  amka: 'AMKAL',
  apex: 'Apeks',
  avg: 'AVANGAR',
  bne: 'Bad News Eagles',
  cw: 'Copenhagen Wolves',
  ent: 'Entropiq',
  flip: 'Flipsid3',
  forz: 'forZe',
  gray: 'Grayhound',
  intz: 'INTZ',
  king: 'Kinguin',
  meti: 'Metizport',
  mss: 'mousesports',
  nemi: 'Nemiga',
  out: 'Outsiders',
  rog: 'Rogue',
  spc: 'Space Soldiers',
  splc: 'Splyce',
  tit: 'Titan',
  wins: 'Winstrike',
  ecst: 'ECSTATIC',
  penta: 'PENTA'
};
const teamName = code => TEAM_NAMES[code] || code.toUpperCase();
const CUSTOM_THEME = {
  id: 'custom',
  group: 'Custom',
  name: 'Custom',
  base: '#0b0f13',
  accent: '#2fd8a4',
  data: '',
  map: '',
  shot: '',
  logo: '',
  pattern: 'dots'
};
// The theme to apply: picture choices from the settings filled in, scene kind decided.
function themeById(id, custom = state.settings?.customTheme) {
  const st = state.settings || {};
  let t = THEMES.find(x => x.id === id) || THEMES[0];
  if (id === 'custom') {
    const c = { ...CUSTOM_THEME, ...custom };
    if (!c.map && c.art && !c.logo) c.map = c.art; // older settings: art = a radar in the background
    t = { ...c, id: 'custom', name: 'Custom' };
  }
  const shot = t.map ? (id === 'custom' ? t.shot : st.themeShots?.[t.id]) || t.map : '';
  return { ...t, shot, scene: t.map ? 'map' : t.logo ? 'team' : 'pattern' };
}
// Text on the accent color: dark on light accents (Vitality yellow), white on dark ones (FaZe red).
function inkFor(hex) {
  const [r, g, b] = [1, 3, 5]
    .map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#0a0a0a' : '#ffffff';
}
function themeColors(t) {
  const st = document.documentElement.style;
  st.setProperty('--base', t.base);
  st.setProperty('--accent', t.accent);
  st.setProperty('--accent-ink', inkFor(t.accent));
  if (t.data) st.setProperty('--blue', t.data);
  else st.removeProperty('--blue');
}
function applyTheme(t) {
  themeColors(t);
  const remember = x => {
    try {
      localStorage.setItem('theme', JSON.stringify(x));
    } catch {}
  };
  // The picture URLs are cached with the theme so the next start shows them straight away.
  Scene.set(t, urls => {
    Object.assign(t, urls);
    remember(t);
  });
  remember(t);
  shownTheme = t;
  backdrop = '';
  windowIcon();
}
// Utility and My scenarios show their selected map behind the page, in the theme's colors. An open
// match or selected map in Maps uses that map's own theme (its screenshot and colors).
let shownTheme = null,
  backdrop = '';
function pageBackdrop() {
  const match =
    state.view === 'matches' && state.demo ? state.analysis?.map || state.demo.summary?.map || state.demo.failure?.map || '' : '';
  const themedMap = match || (state.view === 'maps' ? state.mp.map : '') || '';
  const map =
    themedMap ||
    (state.view === 'utility' && state.ut.map !== 'all'
      ? state.ut.map
      : state.view === 'training' && state.tr?.drill === 'scenario'
        ? state.sc?.edit?.map || state.sc?.map
        : '') ||
    '';
  const key = themedMap ? `map-theme:${themedMap}` : map;
  if (key === backdrop || !shownTheme) return;
  const wasMapTheme = backdrop.startsWith('map-theme:');
  backdrop = key;
  if (themedMap) return mapPageTheme(themedMap);
  if (wasMapTheme) themeColors(shownTheme);
  if (!map) return Scene.set(shownTheme);
  // No CS2 screenshot: the map name makes the scene fall back to its radar.
  mapShot(map).then(shot => {
    if (backdrop === map) Scene.set({ ...shownTheme, scene: 'map', map, shot: shot || map, photoUrl: '' });
  });
}
// The map theme's colors (maps without one: a neutral base, the map's color as accent) and the
// screenshot mapShot picks; no CS2 screenshot falls back to the radar, as for a map theme.
function mapPageTheme(map) {
  const own = THEMES.find(t => t.map === map);
  const t = { ...(own || { base: '#0b0f13', accent: MAPS[map]?.[1] || shownTheme.accent }), scene: 'map', map, pattern: '', logo: '' };
  const key = backdrop;
  mapShot(map).then(shot => {
    if (backdrop !== key) return;
    themeColors(t);
    Scene.set({ ...t, shot: shot || map, photoUrl: '' });
  });
}
// The taskbar icon follows the theme: the top bar's logo, with its colors resolved, drawn at 256 px.
// Debounced, as dragging a custom color applies the theme many times a second.
let iconTimer = 0;
function windowIcon() {
  clearTimeout(iconTimer);
  iconTimer = setTimeout(() => {
    const live = document.querySelector('.brand-mark');
    if (!live || !window.api?.setWindowIcon) return;
    const svg = live.cloneNode(true),
      copies = svg.querySelectorAll('*');
    live.querySelectorAll('*').forEach((el, i) => {
      const cs = getComputedStyle(el);
      for (const p of ['fill', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stop-color'])
        copies[i].style.setProperty(p, cs.getPropertyValue(p));
    });
    svg.querySelector('.bm-badge').style.fill = 'url(#bmFill)';
    svg.querySelector('.bm-reticle').style.transform = '';
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    svg.setAttribute('width', 256);
    svg.setAttribute('height', 256);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = c.height = 256;
      c.getContext('2d').drawImage(img, 0, 0, 256, 256);
      try {
        window.api.setWindowIcon(c.toDataURL('image/png')).catch(() => {});
      } catch {}
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
  }, 150);
}
// The last theme is cached so the window opens in it before the settings have loaded.
try {
  const t = JSON.parse(localStorage.getItem('theme'));
  if (t?.base) applyTheme(t);
} catch {}
const cssVar = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// Theme gallery (DemoLab, teams, maps) plus a custom theme. Previews use the same pictures as the
// backdrop; a map theme also offers the other screenshots CS2 has of that map.
const PATTERN_NAMES = [
  ['', 'None'],
  ['hex', 'Hexagons'],
  ['tri', 'Triangles'],
  ['grid', 'Grid'],
  ['diag', 'Stripes'],
  ['dots', 'Dots']
];
// A map theme shows the map's emblem with the two bars beside it, like a title next to an icon.
function themePreview(t) {
  const p = h('span', {
    class: `theme-prev ${t.group === 'Maps' ? 'map' : ''}`,
    style: { '--sw-base': t.base, '--sw-accent': t.accent, '--sw-data': t.data || t.accent }
  });
  const tile = !t.map && Scene.patternTile(t.pattern, t.accent);
  if (tile)
    p.append(h('i', { class: 'tp-pattern', style: { backgroundImage: tile.url, backgroundSize: `${tile.w / 2}px ${tile.h / 2}px` } }));
  if (t.map) {
    p.append(
      artImg('tp-photo', Scene.shotUrl(t.shot, true), img => {
        img.classList.add('radar');
        img.src = `radar/${t.map}.png`;
      })
    );
    if (t.group === 'Maps') p.append(mapEmblem(t.map, 'tp-emblem'));
  }
  if (t.logo) {
    // Shown once both the picture and its look (neon or lit, see Scene.teamLook) are known.
    let waiting = 2;
    const ready = () => {
      if (!--waiting) img.classList.add('ready');
    };
    const img = h('img', { class: 'tp-logo', alt: '', onload: ready });
    Scene.teamUrl(t.logo).then(u => {
      if (u) img.src = u;
    });
    Scene.teamLook(t.logo).then(look => {
      img.style.filter = Scene.neonFilter(`sw-neon-${t.id}`, t.accent, 0.32, look);
      ready();
    });
    p.append(img);
  }
  p.append(h('i', { class: 'tp-nav' }), h('i', { class: 'tp-bar' }), h('i', { class: 'tp-bar data' }));
  return p;
}
function themeCard() {
  const cur = state.settings.theme || 'demolab';
  const curT = themeById(cur);
  const pick = async id => {
    applyTheme(themeById(id));
    await save({ theme: id });
    renderThemes();
  };
  const swatch = t =>
    h(
      'button',
      { class: `theme-sw ${t.id === cur ? 'on' : ''}`, title: t.name, onclick: () => pick(t.id) },
      themePreview(t),
      h('span', { class: 'theme-name' }, t.name, t.id === cur ? icon(ICONS.check) : null)
    );
  const group = (title, list) => [
    h('div', { class: 'sub-head' }, title),
    h('div', { class: 'theme-grid' }, ...list.map(t => swatch(themeById(t.id))))
  ];

  // The screenshots CS2 has of the current map theme's map.
  const shots = h('div', { class: 'theme-shots' });
  const setShot = async name => {
    if (cur === 'custom') await save({ customTheme: { ...state.settings.customTheme, shot: name } });
    else await save({ themeShots: { [cur]: name } });
    applyTheme(themeById(cur));
    renderThemes();
  };
  if (curT.map) {
    Scene.list().then(l => {
      const names = l?.maps?.[curT.map] || [];
      if (!names.length) {
        shots.replaceChildren(h('div', { class: 'hint' }, 'CS2 wasn’t found, so the map’s radar is shown instead of a picture.'));
        return;
      }
      shots.replaceChildren(
        ...names.map((n, i) =>
          h(
            'button',
            { class: `theme-shot ${n === curT.shot ? 'on' : ''}`, title: `Picture ${i + 1}`, onclick: () => setShot(n) },
            artImg('', Scene.shotUrl(n, true), () => {}),
            h('span', { class: 'theme-shot-n' }, n === curT.shot ? icon(ICONS.check) : i + 1)
          )
        )
      );
    });
  }
  const shotPicker = curT.map
    ? [h('div', { class: 'sub-head' }, `${curT.name === 'Custom' ? mapName(curT.map) : curT.name} — picture`), shots]
    : [];

  const c = themeById('custom');
  const edit = (patch, live) => {
    const next = { ...state.settings.customTheme, ...patch };
    applyTheme(themeById('custom', next));
    if (!live) save({ theme: 'custom', customTheme: next }).then(renderThemes);
  };
  const color = (key, label, value, fallback) =>
    h(
      'label',
      { class: 'theme-color' },
      h('input', {
        type: 'color',
        value: value || fallback,
        oninput: e => edit({ [key]: e.target.value }, true),
        onchange: e => edit({ [key]: e.target.value }, false)
      }),
      label
    );
  const teamIcon = code => (code ? artImg('pick-emblem', Scene.teamUrl(code)) : pickSvg(PICK_ICONS.users));
  const teamSelect = h(
    'span',
    {},
    select(c.logo || '', [['', 'No logo'], ...(c.logo ? [[c.logo, teamName(c.logo)]] : [])], () => {}, {
      seg: false,
      search: true,
      icon: teamIcon,
      noun: 'teams'
    })
  );
  Scene.list().then(l => {
    const codes = (l?.teams || []).slice().sort((a, b) => teamName(a).localeCompare(teamName(b)));
    teamSelect.replaceChildren(
      select(
        c.logo || '',
        [['', 'No logo'], ...codes.map(code => [code, teamName(code)])],
        v => edit({ logo: v, map: v ? '' : c.map, art: '' }, false),
        { seg: false, search: true, icon: teamIcon, noun: 'teams' }
      )
    );
  });
  const maps = Object.keys(MAPS);
  return h(
    'div',
    { class: 'card' },
    h(
      'div',
      { class: 'desc' },
      'Colors and a backdrop that moves as you scroll. Map themes use the map’s screenshots and team themes the team’s logo, both from your CS2 install.'
    ),
    ...group(
      'DemoLab',
      THEMES.filter(t => t.group === 'DemoLab')
    ),
    ...group(
      'Teams',
      THEMES.filter(t => t.group === 'Teams')
    ),
    ...group(
      'Maps',
      THEMES.filter(t => t.group === 'Maps')
    ),
    ...(cur !== 'custom' ? shotPicker : []),
    h('div', { class: 'sub-head' }, 'Your own'),
    h(
      'div',
      { class: 'theme-custom' },
      swatch(c),
      h(
        'div',
        { class: 'theme-custom-ctl' },
        color('base', 'Background', c.base, CUSTOM_THEME.base),
        color('accent', 'Accent', c.accent, CUSTOM_THEME.accent),
        color('data', 'Highlights', c.data, c.accent),
        c.data ? h('button', { class: 'link-btn', onclick: () => edit({ data: '' }, false) }, 'Highlights = accent') : null
      ),
      h(
        'div',
        { class: 'theme-custom-ctl' },
        h(
          'label',
          { class: 'theme-color' },
          select(
            c.map || '',
            [['', 'No map'], ...maps.map(m => [m, mapName(m)])],
            v => edit({ map: v, shot: '', logo: v ? '' : c.logo, art: '' }, false),
            { seg: false, icon: pickMap, noun: 'maps' }
          ),
          'Map picture'
        ),
        h('label', { class: 'theme-color' }, teamSelect, 'Team logo'),
        h(
          'label',
          { class: 'theme-color' },
          select(c.pattern || '', PATTERN_NAMES, v => edit({ pattern: v }, false), {
            seg: true,
            cls: 'pick-patterns',
            icon: v => {
              const tile = Scene.patternTile(v, c.accent);
              return tile
                ? h('span', { class: 'pick-pattern', style: { backgroundImage: tile.url }, 'aria-hidden': 'true' })
                : pickSvg(PICK_ICONS.grid);
            }
          }),
          'Pattern'
        )
      )
    ),
    ...(cur === 'custom' ? shotPicker : [])
  );
}

// The Theme page: theme gallery and interface size.
function renderThemes() {
  const st = state.settings;
  renderContent(
    $('#view-themes'),
    'themes',
    h(
      'div',
      { class: 'page theme-page' },
      h('div', { class: 'page-head' }, h('h2', {}, 'Theme')),
      themeCard(),
      h(
        'div',
        { class: 'card' },
        h('h3', {}, 'Display'),
        row(
          'Interface size',
          select(
            String(st.uiScale || 0),
            [
              ['0', `Automatic (now ${Math.round((st.uiScale ? autoScale() : api.getZoom()) * 100)}%)`],
              ['0.9', '90%'],
              ['1', '100%'],
              ['1.1', '110%'],
              ['1.25', '125%'],
              ['1.4', '140%'],
              ['1.6', '160%'],
              ['1.8', '180%'],
              ['2', '200%']
            ],
            v =>
              save({ uiScale: +v }).then(() => {
                applyScale();
                renderThemes();
              }),
            { seg: false, icon: () => pickSvg(PICK_ICONS.monitor) }
          ),
          'Automatic follows the window: everything is drawn bigger on large screens, about 30% at 2560 × 1440 and 80% at 3840 × 2160.'
        )
      )
    )
  );
}

