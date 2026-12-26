/* global h, hL, state, Scene, THEMES, mapColor, mapName */
'use strict';

// Map pictures from the player's CS2 install + map thumbnails (extracted from app.js; loaded after
// it). Keeps the legacy global names used by Overview/Maps/Highlights/feature modules.

// Official emblem, with initials until the art is ready.
function mapThumb(map, fallback) {
  return hL(
    'div',
    { class: 'map-thumb', style: { '--c': mapColor(map) } },
    map ? mapEmblem(map, 'map-thumb-emblem') : null,
    hL('span', {}, map ? mapName(map).slice(0, 3).toUpperCase() : fallback)
  );
}

// ---------- Map pictures from CS2 (Maps page, map themes) ----------
// The map-picker screenshot (the one chosen for the map's theme, else the first) and the map's vector
// emblem, read from the player's CS2 install; null when CS2 or the picture isn't there.
function mapShot(map) {
  return Scene.list().then(l => {
    const shots = l?.maps?.[map] || [];
    const chosen = state.settings?.themeShots?.[THEMES.find(t => t.map === map)?.id];
    return shots.includes(chosen) ? chosen : shots[0];
  });
}
const mapShotUrl = (map, thumb = false) => mapShot(map).then(shot => (shot ? Scene.shotUrl(shot, thumb) : null));
const mapIconUrl = map => Scene.list().then(l => (l?.icons?.includes(map) ? Scene.mapIconUrl(map) : null));
// An <img> that fades in once loaded; one the browser already has shows at once, so pages that render
// again while demos are read don't blink. missing(img) runs when there is no picture.
function artImg(cls, url, missing = img => img.remove()) {
  const img = hL('img', { class: cls, alt: '', draggable: 'false', onload: () => img.classList.add('ready') });
  url.then(u => {
    if (!u) return missing(img);
    img.src = u;
    if (img.complete) img.classList.add('ready');
  });
  return img;
}
const mapEmblem = (map, cls) => artImg(cls, mapIconUrl(map));

