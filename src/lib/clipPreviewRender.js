// Deterministic software 3D blockout renderer for ClipPreview plans. Emits standalone SVG frames
// (no DOM/Canvas/WebGL/GPU dependency) that work in Node tests and the Electron renderer (as data URL
// images), covering the full clip window with a perspective camera view and a simple minimap inset.
const ClipPreviewRender = (() => {
  const DEFAULT_WIDTH = 720;
  const DEFAULT_HEIGHT = 405;
  const TEAM_COLORS = Object.freeze({ T: '#e6a23c', CT: '#4f9de8', unknown: '#a0aab8' });
  const NADE_COLORS = Object.freeze({
    smoke: '#b8c0c8',
    flash: '#ffe066',
    he: '#ff6b4a',
    molotov: '#ff8b3d',
    decoy: '#7aa7ff'
  });
  const MIN_NEAR = 4;
  const MAX_MESH_TRIANGLES = 1200;
  const MESH_LIGHT = (() => {
    const v = [0.35, -0.45, 0.82];
    const len = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / len, v[1] / len, v[2] / len];
  })();
  const DEFAULT_TRIANGLE_RGB = [69, 97, 127];
  const triangleCache = new WeakMap();

  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const round = (v, digits = 1) => {
    const f = 10 ** digits;
    return Math.round(v * f) / f;
  };
  const esc = value =>
    String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const rad = deg => (deg * Math.PI) / 180;

  function sub(a, b) {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  }
  function dot(a, b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  }
  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function normalize(v) {
    const len = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / len, v[1] / len, v[2] / len];
  }

  function colorToRgb(color) {
    if (Array.isArray(color) && color.length >= 3) {
      const rgb = color.slice(0, 3).map(Number);
      if (rgb.every(Number.isFinite)) return rgb.map(v => clamp(v, 0, 255));
      return null;
    }
    if (typeof color !== 'string') return null;
    const match = /^#([0-9a-f]{6})$/i.exec(color.trim());
    if (!match) return null;
    const n = parseInt(match[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function rgbToHex(rgb) {
    const byte = value =>
      clamp(Math.round(Number(value) || 0), 0, 255).toString(16).padStart(2, '0');
    return `#${byte(rgb[0])}${byte(rgb[1])}${byte(rgb[2])}`;
  }

  function validPoint(point) {
    return (
      Array.isArray(point) &&
      point.length >= 3 &&
      Number.isFinite(Number(point[0])) &&
      Number.isFinite(Number(point[1])) &&
      Number.isFinite(Number(point[2]))
    );
  }

  function normalizeTriangle(tri) {
    let rawPoints = null;
    let rawColor = null;
    let rawNormal = null;
    if (Array.isArray(tri)) {
      rawPoints = tri;
    } else if (tri && typeof tri === 'object') {
      rawPoints = tri.points || tri.vertices || tri.v || null;
      rawColor = tri.color ?? null;
      rawNormal = tri.normal ?? null;
    }
    if (!Array.isArray(rawPoints) || rawPoints.length !== 3 || !rawPoints.every(validPoint)) return null;
    const points = rawPoints.map(p => [Number(p[0]), Number(p[1]), Number(p[2])]);
    let normal = null;
    if (Array.isArray(rawNormal) && rawNormal.length >= 3) {
      const n = rawNormal.slice(0, 3).map(Number);
      if (n.every(Number.isFinite)) normal = normalize(n);
    }
    return { points, color: colorToRgb(rawColor), normal };
  }

  // Accepts plain `[[x,y,z],...]` triangles (older/custom providers) and richer
  // `{ points, color, normal }` entries from the local map.bin provider. The renderer caps the
  // triangle list deterministically so a huge mesh can never blow up SVG frame generation.
  function triangleList(blockout) {
    const raw = Array.isArray(blockout?.triangles) ? blockout.triangles : null;
    if (!raw || !raw.length) return [];
    const cached = triangleCache.get(raw);
    if (cached) return cached;
    const count = Math.min(raw.length, MAX_MESH_TRIANGLES);
    const out = [];
    for (let i = 0; i < count; i++) {
      const index = count === raw.length ? i : Math.floor((i * raw.length) / count);
      const tri = normalizeTriangle(raw[index]);
      if (tri) out.push(tri);
    }
    triangleCache.set(raw, out);
    return out;
  }

  function shadeTriangle(tri) {
    const rgb = tri.color || DEFAULT_TRIANGLE_RGB;
    let intensity = 0.78;
    if (tri.normal) {
      const ndl = Math.abs(dot(tri.normal, MESH_LIGHT));
      intensity = 0.55 + 0.45 * clamp(ndl, 0, 1);
    }
    return rgbToHex([rgb[0] * intensity, rgb[1] * intensity, rgb[2] * intensity]);
  }

  function makeProjector(camera, width, height) {
    const pos = Array.isArray(camera?.position) ? camera.position : [0, 0, 64];
    const yaw = rad(Number(camera?.yaw) || 0);
    const pitch = rad(Number(camera?.pitch) || 0);
    const fov = clamp(Number(camera?.fov) || 90, 20, 160);
    const forward = [Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), -Math.sin(pitch)];
    let right = cross(forward, [0, 0, 1]);
    if (Math.hypot(right[0], right[1], right[2]) < 1e-6) right = [1, 0, 0];
    else right = normalize(right);
    const up = normalize(cross(right, forward));
    const focal = width / 2 / Math.tan(rad(fov) / 2);
    const cx = width / 2;
    const cy = height / 2;
    const toCam = p => {
      const rel = sub(p, pos);
      return { x: dot(rel, right), y: dot(rel, up), z: dot(rel, forward) };
    };
    const projectCam = c => {
      if (c.z < MIN_NEAR) return null;
      return { x: cx + (c.x / c.z) * focal, y: cy - (c.y / c.z) * focal, z: c.z };
    };
    const project = p => projectCam(toCam(p));
    const projectSegment = (a, b) => {
      let ca = toCam(a);
      let cb = toCam(b);
      if (ca.z < MIN_NEAR && cb.z < MIN_NEAR) return null;
      if (ca.z < MIN_NEAR) {
        const t = (MIN_NEAR - ca.z) / (cb.z - ca.z);
        ca = { x: ca.x + (cb.x - ca.x) * t, y: ca.y + (cb.y - ca.y) * t, z: MIN_NEAR };
      } else if (cb.z < MIN_NEAR) {
        const t = (MIN_NEAR - cb.z) / (ca.z - cb.z);
        cb = { x: cb.x + (ca.x - cb.x) * t, y: cb.y + (ca.y - cb.y) * t, z: MIN_NEAR };
      }
      const pa = projectCam(ca);
      const pb = projectCam(cb);
      if (!pa || !pb) return null;
      return [pa, pb];
    };
    const projectPolygon = points => {
      const camPoints = points.map(toCam);
      const clipped = [];
      for (let i = 0; i < camPoints.length; i++) {
        const cur = camPoints[i];
        const next = camPoints[(i + 1) % camPoints.length];
        const curIn = cur.z >= MIN_NEAR;
        const nextIn = next.z >= MIN_NEAR;
        if (curIn) clipped.push(cur);
        if (curIn !== nextIn) {
          const t = (MIN_NEAR - cur.z) / (next.z - cur.z);
          clipped.push({
            x: cur.x + (next.x - cur.x) * t,
            y: cur.y + (next.y - cur.y) * t,
            z: MIN_NEAR
          });
        }
      }
      if (clipped.length < 3) return null;
      const projected = clipped.map(projectCam).filter(Boolean);
      return projected.length >= 3 ? projected : null;
    };
    return { pos, forward, right, up, focal, project, projectSegment, projectPolygon, toCam };
  }

  function worldStats(plan) {
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    let count = 0;
    const add = (x, y, z) => {
      if (![x, y, z].every(Number.isFinite)) return;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
      count++;
    };
    for (const frame of plan.frames || []) {
      for (const p of frame.players || []) add(p.x, p.y, p.z);
      if (frame.camera?.position) add(frame.camera.position[0], frame.camera.position[1], frame.camera.position[2]);
      for (const marker of frame.markers?.kills || []) {
        if (marker.position) add(marker.position[0], marker.position[1], marker.position[2]);
      }
    }
    if (!count) {
      minX = -400;
      maxX = 400;
      minY = -400;
      maxY = 400;
      minZ = 0;
      maxZ = 128;
    }
    const floorZ = round(minZ - 4, 0);
    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const half = clamp(Math.max(spanX, spanY, 700) / 2 + 260, 500, 1600);
    const snap = 64;
    return {
      minX,
      maxX,
      minY,
      maxY,
      minZ,
      maxZ,
      floorZ,
      x0: Math.floor((cx - half) / snap) * snap,
      x1: Math.ceil((cx + half) / snap) * snap,
      y0: Math.floor((cy - half) / snap) * snap,
      y1: Math.ceil((cy + half) / snap) * snap
    };
  }

  // Map/mesh provider seam: the local MVP always starts from the synthetic blockout. A future local
  // CS2 map provider (Source2Viewer/VRF export -> glb -> slim-map map.bin S3D2 or .mesh) can be passed
  // as options.mapProvider/{resolve} without touching the frame/camera/renderer code. No game assets
  // are bundled or downloaded here.
  function syntheticMapProvider(_plan, { stats } = {}) {
    return {
      kind: 'synthetic',
      label: 'Synthetic blockout',
      stats,
      walls: null
    };
  }

  function resolveMapBlockout(plan, { stats = null, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT, mapProvider = null } = {}) {
    const baseStats = stats || worldStats(plan);
    let provided = null;
    try {
      if (typeof mapProvider === 'function') provided = mapProvider(plan, { stats: baseStats, width, height });
      else if (mapProvider && typeof mapProvider.resolve === 'function') {
        provided = mapProvider.resolve(plan, { stats: baseStats, width, height });
      }
    } catch {
      provided = null;
    }
    const fallback = syntheticMapProvider(plan, { stats: baseStats, width, height });
    if (!provided || typeof provided !== 'object' || Array.isArray(provided)) return fallback;
    return {
      ...fallback,
      ...provided,
      kind: typeof provided.kind === 'string' ? provided.kind : fallback.kind,
      label: typeof provided.label === 'string' ? provided.label : fallback.label,
      stats: provided.stats && typeof provided.stats === 'object' ? { ...baseStats, ...provided.stats } : baseStats,
      walls: Array.isArray(provided.walls) ? provided.walls : fallback.walls
    };
  }

  function renderFrameSvg(plan, frame, options = {}) {
    const width = Number(options.width) > 0 ? Math.round(Number(options.width)) : DEFAULT_WIDTH;
    const height = Number(options.height) > 0 ? Math.round(Number(options.height)) : DEFAULT_HEIGHT;
    const blockout = options.blockout || resolveMapBlockout(plan, { ...options, width, height });
    const stats = blockout.stats || options.stats || worldStats(plan);
    const camera = frame?.camera || { position: [0, 0, 64], yaw: 0, pitch: 0, fov: 90 };
    const proj = makeProjector(camera, width, height);
    const scale = width / DEFAULT_WIDTH;
    const parts = [];
    const meshTriangles = triangleList(blockout);
    const hasMesh = meshTriangles.length > 0;

    parts.push(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Clip preview blockout">`
    );
    parts.push(
      `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1320"/><stop offset="0.58" stop-color="#142235"/><stop offset="1" stop-color="#1a2b3c"/></linearGradient>` +
        `<linearGradient id="floor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1b2a3a" stop-opacity="0.9"/><stop offset="1" stop-color="#0c141f" stop-opacity="0.95"/></linearGradient></defs>`
    );
    parts.push(`<rect width="${width}" height="${height}" fill="url(#sky)"/>`);

    // Perspective ground plane grid (synthetic blockout only; a local map mesh draws real geometry).
    const gridZ = stats.floorZ;
    if (!hasMesh) {
      const gridPath = [];
      const step = 128;
      for (let x = stats.x0; x <= stats.x1; x += step) {
        const seg = proj.projectSegment([x, stats.y0, gridZ], [x, stats.y1, gridZ]);
        if (seg) gridPath.push(`M${round(seg[0].x)} ${round(seg[0].y)}L${round(seg[1].x)} ${round(seg[1].y)}`);
      }
      for (let y = stats.y0; y <= stats.y1; y += step) {
        const seg = proj.projectSegment([stats.x0, y, gridZ], [stats.x1, y, gridZ]);
        if (seg) gridPath.push(`M${round(seg[0].x)} ${round(seg[0].y)}L${round(seg[1].x)} ${round(seg[1].y)}`);
      }
      parts.push(`<rect width="${width}" height="${height}" fill="url(#floor)" opacity="0.18"/>`);
      if (gridPath.length) {
        parts.push(
          `<path d="${gridPath.join('')}" fill="none" stroke="#7fa8d8" stroke-opacity="0.22" stroke-width="${Math.max(1, round(scale))}"/>`
        );
      }
    }

    // Build 3D renderables sorted back-to-front (painter's algorithm): map triangles/walls + players.
    const renderables = [];
    const wallHeight = Number.isFinite(Number(blockout.wallHeight)) ? Number(blockout.wallHeight) : 260;
    let walls;
    if (Array.isArray(blockout.walls)) walls = blockout.walls;
    else if (hasMesh) walls = [];
    else
      walls = [
        [
          [stats.x0, stats.y0],
          [stats.x1, stats.y0]
        ],
        [
          [stats.x1, stats.y0],
          [stats.x1, stats.y1]
        ],
        [
          [stats.x1, stats.y1],
          [stats.x0, stats.y1]
        ],
        [
          [stats.x0, stats.y1],
          [stats.x0, stats.y0]
        ]
      ];
    // Local/custom mesh triangles: colored, near-clipped, depth-sorted and bounded by triangleList.
    for (const tri of meshTriangles) {
      const pp = proj.projectPolygon(tri.points);
      if (!pp) continue;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of pp) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      if (maxX < 0 || minX > width || maxY < 0 || minY > height) continue;
      const depth = pp.reduce((sum, p) => sum + p.z, 0) / pp.length;
      const fill = shadeTriangle(tri);
      renderables.push({
        depth,
        svg: `<polygon points="${pp.map(p => `${round(p.x)},${round(p.y)}`).join(' ')}" fill="${fill}" fill-opacity="0.9" stroke="${fill}" stroke-opacity="0.45" stroke-width="${round(Math.max(0.5, 0.7 * scale), 2)}"/>`
      });
    }
    for (const [a, b] of walls) {
      const p1 = [a[0], a[1], gridZ];
      const p2 = [b[0], b[1], gridZ];
      const p3 = [b[0], b[1], gridZ + wallHeight];
      const p4 = [a[0], a[1], gridZ + wallHeight];
      const pp = [p1, p2, p3, p4].map(proj.project);
      if (pp.some(p => !p)) continue;
      const depth = [p1, p2, p3, p4].reduce((sum, p) => sum + proj.toCam(p).z, 0) / 4;
      renderables.push({
        depth,
        svg: `<polygon points="${pp.map(p => `${round(p.x)},${round(p.y)}`).join(' ')}" fill="#37506d" fill-opacity="0.28" stroke="#8db5e0" stroke-opacity="0.35" stroke-width="${Math.max(1, round(scale))}"/>`
      });
    }

    for (const p of frame?.players || []) {
      const base = [p.x, p.y, p.z];
      const feet = proj.project(base);
      const head = proj.project([p.x, p.y, p.z + 72]);
      if (!feet || !head) continue;
      const cz = proj.toCam(base).z;
      const color = TEAM_COLORS[p.team] || TEAM_COLORS.unknown;
      const distScale = clamp(1 / Math.max(0.02, cz / 500), 0.35, 2.4);
      const bodyWidth = clamp(7 * scale * distScale, 2.6, 18);
      const headR = clamp(4.2 * scale * distScale, 2.2, 10);
      const opacity = p.alive ? 1 : 0.32;
      const partsPlayer = [];
      if (p.isPov) {
        const ringR = clamp(15 * scale * distScale, 8, 30);
        partsPlayer.push(
          `<circle cx="${round(feet.x)}" cy="${round(feet.y)}" r="${round(ringR)}" fill="none" stroke="#6ef0d0" stroke-width="${round(1.6 * scale)}" stroke-opacity="0.75"/>`
        );
      }
      if (p.alive) {
        partsPlayer.push(
          `<line x1="${round(feet.x)}" y1="${round(feet.y)}" x2="${round(head.x)}" y2="${round(head.y)}" stroke="${color}" stroke-width="${round(bodyWidth)}" stroke-linecap="round" opacity="${opacity}"/>`
        );
        partsPlayer.push(
          `<circle cx="${round(head.x)}" cy="${round(head.y)}" r="${round(headR)}" fill="${color}" stroke="#081018" stroke-width="${round(1.4 * scale)}" opacity="${opacity}"/>`
        );
        const hp = clamp(Number(p.health) || 0, 0, 100) / 100;
        const barW = clamp(34 * scale * distScale, 18, 58);
        const barY = head.y - headR - 8 * scale;
        partsPlayer.push(
          `<rect x="${round(head.x - barW / 2)}" y="${round(barY)}" width="${round(barW)}" height="${round(3.5 * scale)}" rx="${round(1.5 * scale)}" fill="#09111b" opacity="0.72"/>` +
            `<rect x="${round(head.x - barW / 2)}" y="${round(barY)}" width="${round(barW * hp)}" height="${round(3.5 * scale)}" rx="${round(1.5 * scale)}" fill="${hp > 0.5 ? '#5bd68a' : hp > 0.25 ? '#e6b84a' : '#e85d5d'}"/>`
        );
      } else {
        partsPlayer.push(
          `<line x1="${round(feet.x - 6)}" y1="${round(feet.y - 6)}" x2="${round(feet.x + 6)}" y2="${round(feet.y + 6)}" stroke="${color}" stroke-width="${round(2.2 * scale)}" opacity="0.5"/>` +
            `<line x1="${round(feet.x + 6)}" y1="${round(feet.y - 6)}" x2="${round(feet.x - 6)}" y2="${round(feet.y + 6)}" stroke="${color}" stroke-width="${round(2.2 * scale)}" opacity="0.5"/>`
        );
      }
      const name = String(p.name || '').slice(0, 16);
      partsPlayer.push(
        `<text x="${round(head.x)}" y="${round(head.y - headR - 12 * scale)}" text-anchor="middle" font-family="system-ui,Segoe UI,sans-serif" font-size="${round(10.5 * scale)}" font-weight="600" fill="${p.alive ? '#eaf2fb' : '#91a2b5'}" paint-order="stroke" stroke="#081018" stroke-width="${round(3 * scale)}" stroke-opacity="0.75">${esc(name)}</text>`
      );
      renderables.push({ depth: cz, svg: partsPlayer.join('') });
    }
    renderables.sort((a, b) => b.depth - a.depth);
    for (const item of renderables) parts.push(item.svg);

    // Event markers: tracers, grenades, kills.
    for (const tracer of frame?.markers?.tracers || []) {
      const seg = proj.projectSegment(tracer.origin, tracer.end);
      if (!seg) continue;
      parts.push(
        `<line x1="${round(seg[0].x)}" y1="${round(seg[0].y)}" x2="${round(seg[1].x)}" y2="${round(seg[1].y)}" stroke="#ffd166" stroke-opacity="0.25" stroke-width="${round(5 * scale)}" stroke-linecap="round"/>` +
          `<line x1="${round(seg[0].x)}" y1="${round(seg[0].y)}" x2="${round(seg[1].x)}" y2="${round(seg[1].y)}" stroke="#ffe6a3" stroke-width="${round(1.7 * scale)}" stroke-linecap="round"/>`
      );
    }
    for (const nade of frame?.markers?.grenades || []) {
      const p = proj.project([nade.x, nade.y, Math.max(nade.z, stats.floorZ + 4)]);
      if (!p) continue;
      const color = NADE_COLORS[nade.type] || '#d0d8e2';
      const effect = nade.phase === 'effect';
      const baseR = clamp((effect ? 24 : 8) * scale * clamp(500 / Math.max(50, p.z), 0.5, 2.2), 4, 70);
      parts.push(
        `<circle cx="${round(p.x)}" cy="${round(p.y)}" r="${round(baseR * (effect ? 0.7 + 0.3 * (nade.progress || 0) : 1))}" fill="${color}" fill-opacity="${effect ? 0.28 : 0.75}" stroke="${color}" stroke-opacity="0.85" stroke-width="${round(1.5 * scale)}"/>`
      );
      if (effect) {
        parts.push(
          `<text x="${round(p.x)}" y="${round(p.y + 4)}" text-anchor="middle" font-family="system-ui,Segoe UI,sans-serif" font-size="${round(10 * scale)}" font-weight="700" fill="#f4f8ff" paint-order="stroke" stroke="#081018" stroke-width="${round(3 * scale)}">${esc(String(nade.type).toUpperCase())}</text>`
        );
      }
    }
    for (const kill of frame?.markers?.kills || []) {
      if (!Array.isArray(kill.position)) continue;
      const p = proj.project([kill.position[0], kill.position[1], kill.position[2] + 52]);
      if (!p) continue;
      const r = clamp(9 * scale * clamp(500 / Math.max(50, p.z), 0.6, 2), 5, 22);
      parts.push(
        `<circle cx="${round(p.x)}" cy="${round(p.y)}" r="${round(r)}" fill="#ff4d5a" fill-opacity="0.22" stroke="#ff6b74" stroke-width="${round(2 * scale)}"/>` +
          `<line x1="${round(p.x - r * 0.55)}" y1="${round(p.y - r * 0.55)}" x2="${round(p.x + r * 0.55)}" y2="${round(p.y + r * 0.55)}" stroke="#ffd7da" stroke-width="${round(2.4 * scale)}" stroke-linecap="round"/>` +
          `<line x1="${round(p.x + r * 0.55)}" y1="${round(p.y - r * 0.55)}" x2="${round(p.x - r * 0.55)}" y2="${round(p.y + r * 0.55)}" stroke="#ffd7da" stroke-width="${round(2.4 * scale)}" stroke-linecap="round"/>` +
          `<text x="${round(p.x)}" y="${round(p.y - r - 5 * scale)}" text-anchor="middle" font-family="system-ui,Segoe UI,sans-serif" font-size="${round(10 * scale)}" font-weight="700" fill="#ffd7da" paint-order="stroke" stroke="#081018" stroke-width="${round(3 * scale)}">KILL</text>`
      );
    }

    // 2D minimap inset for orientation (top-down players + camera path/frustum cone).
    if (options.showMinimap !== false) {
      const boxW = 150 * scale;
      const boxH = 150 * scale;
      const bx = width - boxW - 12 * scale;
      const by = height - boxH - 12 * scale;
      const worldW = Math.max(1, stats.x1 - stats.x0);
      const worldH = Math.max(1, stats.y1 - stats.y0);
      const mapX = x => bx + ((x - stats.x0) / worldW) * boxW;
      const mapY = y => by + boxH - ((y - stats.y0) / worldH) * boxH;
      parts.push(
        `<g class="minimap"><rect x="${round(bx)}" y="${round(by)}" width="${round(boxW)}" height="${round(boxH)}" rx="${round(8 * scale)}" fill="#07101a" fill-opacity="0.78" stroke="#7fa8d8" stroke-opacity="0.35" stroke-width="${round(1.2 * scale)}"/>` +
          `<text x="${round(bx + 8 * scale)}" y="${round(by + 15 * scale)}" font-family="system-ui,Segoe UI,sans-serif" font-size="${round(9.5 * scale)}" font-weight="700" fill="#9db8d6">2D radar</text>`
      );
      const camPath = (plan.frames || [])
        .map(f => (f.camera?.position ? [mapX(f.camera.position[0]), mapY(f.camera.position[1])] : null))
        .filter(Boolean);
      if (camPath.length > 1) {
        parts.push(
          `<polyline points="${camPath.map(p => `${round(p[0])},${round(p[1])}`).join(' ')}" fill="none" stroke="#6ef0d0" stroke-opacity="0.35" stroke-width="${round(1.2 * scale)}" stroke-dasharray="${round(3 * scale)} ${round(3 * scale)}"/>`
        );
      }
      for (const p of frame?.players || []) {
        const color = TEAM_COLORS[p.team] || TEAM_COLORS.unknown;
        parts.push(
          `<circle cx="${round(mapX(p.x))}" cy="${round(mapY(p.y))}" r="${round((p.isPov ? 3.4 : 2.5) * scale)}" fill="${color}" fill-opacity="${p.alive ? 0.95 : 0.35}" stroke="${p.isPov ? '#6ef0d0' : '#07101a'}" stroke-width="${round(1 * scale)}"/>`
        );
      }
      if (camera.position) {
        const cx = mapX(camera.position[0]);
        const cy = mapY(camera.position[1]);
        const yaw = rad(Number(camera.yaw) || 0);
        const fovHalf = rad(clamp(Number(camera.fov) || 90, 20, 160) / 2);
        const coneR = 38 * scale;
        // Map world yaw (x right, y up) into minimap coordinates (y inverted).
        const dirAngle = -yaw;
        const c1 = [Math.cos(dirAngle - fovHalf), Math.sin(dirAngle - fovHalf)];
        const c2 = [Math.cos(dirAngle + fovHalf), Math.sin(dirAngle + fovHalf)];
        parts.push(
          `<polygon points="${round(cx)},${round(cy)} ${round(cx + c1[0] * coneR)},${round(cy + c1[1] * coneR)} ${round(cx + c2[0] * coneR)},${round(cy + c2[1] * coneR)}" fill="#6ef0d0" fill-opacity="0.16" stroke="#6ef0d0" stroke-opacity="0.5" stroke-width="${round(1 * scale)}"/>` +
            `<circle cx="${round(cx)}" cy="${round(cy)}" r="${round(3.6 * scale)}" fill="#6ef0d0" stroke="#07101a" stroke-width="${round(1.2 * scale)}"/>`
        );
      }
      parts.push('</g>');
    }

    // HUD overlay: map, preset/camera mode, clip time/frame, approximate badge.
    const camMode = String(frame?.camera?.mode || plan.cameraPlan?.mode || 'pov').toUpperCase();
    const requested = frame?.camera?.requestedMode ? ` (${String(frame.camera.requestedMode)})` : '';
    const phase = frame?.camera?.phase || 'pov';
    const presetName = plan.preset?.name || plan.preset?.id || 'preset';
    const timeSec = Number(frame?.timeSec) || 0;
    const durationSec = Number(plan.clip?.durationSec) || 0;
    const warnCount = Array.isArray(plan.warnings) ? plan.warnings.length : 0;
    const barH = 34 * scale;
    const hudBadge = `${hasMesh ? 'LOCAL MESH · ' : ''}APPROX BLOCKOUT${warnCount ? ` · ${warnCount}⚠` : ''}`;
    // Grow the badge for the longer local-mesh label so it never clips at the SVG right edge;
    // the synthetic badge keeps the original 132x19 box (byte-identical fallback frames).
    const badgeBoxW = Math.max(132, Math.ceil(hudBadge.length * 5.6 + 20)) * scale;
    const badgeW = (badgeBoxW / scale - 10) * scale;
    const badgeX = width - badgeBoxW;
    const badgeTextX = badgeX + badgeW / 2;
    parts.push(
      `<g class="hud"><rect x="0" y="0" width="${width}" height="${round(barH)}" fill="#050b12" fill-opacity="0.68"/>` +
        `<text x="${round(12 * scale)}" y="${round(15 * scale)}" font-family="system-ui,Segoe UI,sans-serif" font-size="${round(11 * scale)}" font-weight="700" fill="#e6eef8">${esc(plan.map || 'unknown')} · ${esc(camMode)}${esc(requested)} · ${esc(phase)}</text>` +
        `<text x="${round(12 * scale)}" y="${round(28 * scale)}" font-family="system-ui,Segoe UI,sans-serif" font-size="${round(9.5 * scale)}" fill="#9db4cd">${esc(presetName)} · ${timeSec.toFixed(2)}s / ${durationSec.toFixed(2)}s · frame ${(frame?.index ?? 0) + 1}/${frame?.frameCount ?? plan.frameCount ?? 0}</text>` +
        `<rect x="${round(badgeX)}" y="${round(7 * scale)}" width="${round(badgeW)}" height="${round(19 * scale)}" rx="${round(5 * scale)}" fill="${warnCount ? '#7a3a1c' : '#1a3248'}" fill-opacity="0.9"/>` +
        `<text x="${round(badgeTextX)}" y="${round(20 * scale)}" text-anchor="middle" font-family="system-ui,Segoe UI,sans-serif" font-size="${round(9 * scale)}" font-weight="700" fill="${warnCount ? '#ffd3a8' : '#b9d7f2'}">${esc(hudBadge)}</text></g>`
    );
    parts.push('</svg>');
    return parts.join('');
  }

  function renderFrames(plan, options = {}) {
    if (!plan || !Array.isArray(plan.frames)) return [];
    const stats = worldStats(plan);
    const blockout = options.blockout || resolveMapBlockout(plan, { ...options, stats });
    return plan.frames.map(frame => ({
      index: frame.index,
      tick: frame.tick,
      timeSec: frame.timeSec,
      progress: frame.progress,
      svg: renderFrameSvg(plan, frame, { ...options, stats, blockout })
    }));
  }

  return {
    DEFAULT_WIDTH,
    DEFAULT_HEIGHT,
    MAX_MESH_TRIANGLES,
    TEAM_COLORS,
    NADE_COLORS,
    worldStats,
    syntheticMapProvider,
    resolveMapBlockout,
    renderFrameSvg,
    renderFrames
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ClipPreviewRender;
