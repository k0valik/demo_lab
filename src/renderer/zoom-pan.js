/* global h, icon, clamp, RADAR_SIZE */
'use strict';

// Shared canvas zoom/pan helpers (extracted from app.js; loaded after it): view math, pointer/wheel
// bindings and the zoom control wrapper used by heatmaps, Maps and the 2D replay.

// ---------- Zoom & pan (heatmaps, Maps page, 2D replay) ----------
// Canvases draw in radar pixels (0…1024). A view is the zoom k plus the radar pixel (x, y) shown at the
// canvas' upper-left corner. The wheel zooms towards the cursor, dragging pans, double-click resets.
const MAX_ZOOM = 12;
const newView = () => ({ k: 1, x: 0, y: 0 });
const resetZoom = v => Object.assign(v, newView());
function clampView(v) {
  v.k = clamp(v.k, 1, MAX_ZOOM);
  const span = RADAR_SIZE - RADAR_SIZE / v.k;
  v.x = clamp(v.x, 0, span);
  v.y = clamp(v.y, 0, span);
}
// Zooms by f keeping the radar pixel under (mx, my) — canvas position in 0…1024 — where it is.
function zoomAt(v, mx, my, f) {
  const wx = v.x + mx / v.k,
    wy = v.y + my / v.k;
  v.k = clamp(v.k * f, 1, MAX_ZOOM);
  v.x = wx - mx / v.k;
  v.y = wy - my / v.k;
  clampView(v);
}
const viewScale = (canvas, v) => (canvas.width / RADAR_SIZE) * v.k;
// Canvas pixel where a radar pixel is drawn, and the 2D-context transform doing the same.
const viewPt = (canvas, v, x, y) => {
  const s = viewScale(canvas, v);
  return [(x - v.x) * s, (y - v.y) * s];
};
function applyView(ctx, canvas, v) {
  const s = viewScale(canvas, v);
  ctx.setTransform(s, 0, 0, s, -v.x * s, -v.y * s);
}

// Makes a canvas zoomable and returns it wrapped with +/−/reset buttons. Several canvases can share
// one view (the heatmap's T and CT maps zoom together); redraw has to repaint all of them.
function zoomable(canvas, v, redraw) {
  const level = h('span', { class: 'zoom-level' });
  v.labels = [...(v.labels || []).filter(l => l.isConnected), level];
  const sync = () => {
    redraw();
    for (const l of v.labels) l.textContent = v.k > 1.01 ? `${v.k.toFixed(1)}×` : '';
    for (const c of document.querySelectorAll('canvas.zoomable')) if (c.zoomView === v) c.classList.toggle('zoomed', v.k > 1.01);
  };
  canvas.zoomView = v;
  canvas.classList.add('zoomable');
  canvas.classList.toggle('zoomed', v.k > 1.01);
  level.textContent = v.k > 1.01 ? `${v.k.toFixed(1)}×` : '';
  const at = e => {
    const r = canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * RADAR_SIZE, ((e.clientY - r.top) / r.height) * RADAR_SIZE];
  };
  canvas.addEventListener(
    'wheel',
    e => {
      e.preventDefault();
      const [mx, my] = at(e);
      zoomAt(v, mx, my, Math.exp(-e.deltaY * 0.0018));
      sync();
    },
    { passive: false }
  );
  let drag = null;
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0 || v.k <= 1.01) return;
    drag = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', e => {
    if (!drag) return;
    const r = canvas.getBoundingClientRect();
    v.x -= (((e.clientX - drag.x) / r.width) * RADAR_SIZE) / v.k;
    v.y -= (((e.clientY - drag.y) / r.height) * RADAR_SIZE) / v.k;
    drag = { x: e.clientX, y: e.clientY };
    clampView(v);
    sync();
  });
  const end = () => {
    drag = null;
    canvas.classList.remove('dragging');
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('dblclick', () => {
    resetZoom(v);
    sync();
  });
  const btn = (title, d, fn) =>
    h(
      'button',
      {
        title,
        onclick: e => {
          e.stopPropagation();
          fn();
          sync();
        }
      },
      icon(d)
    );
  return h(
    'div',
    { class: 'zoom-wrap' },
    canvas,
    h(
      'div',
      { class: 'zoom-ctl' },
      btn('Zoom in (mouse wheel)', '<path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>', () =>
        zoomAt(v, RADAR_SIZE / 2, RADAR_SIZE / 2, 1.5)
      ),
      btn('Zoom out', '<path d="M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>', () =>
        zoomAt(v, RADAR_SIZE / 2, RADAR_SIZE / 2, 1 / 1.5)
      ),
      btn(
        'Whole map (double-click)',
        '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
        () => resetZoom(v)
      ),
      level
    )
  );
}

