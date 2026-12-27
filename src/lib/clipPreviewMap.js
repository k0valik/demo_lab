// Local cached map geometry loader/provider for the clip-preview 3D look-ahead.
//
// Reads FragLight-style compact `map.bin` files (S3D2, or the older colorless S3D1) from
// `<userData>/maps3d/<map>/map.bin` without network access, game launches or bundled Valve assets.
// Format (little-endian):
//   "S3D2" | "S3D1" (4 bytes)
//   uint32 vertexCount, uint32 indexCount, uint32 reserved (16-byte header)
//   float32[3 * vertexCount] positions (Source inches, z up)
//   int8[4 * vertexCount]    normals (x, y, z, 0; normalized in [-127, 127])
//   uint8[4 * vertexCount]   linear RGB vertex colors + 0 (S3D2 only; S3D1 is colorless)
//   uint32[indexCount]       triangle indices (3 per triangle)
//
// The loader validates/limits the file defensively, samples a bounded deterministic subset of the
// largest-area triangles for the SVG blockout renderer (a real CS2 map has millions of tiny
// triangles; uniform stride sampling leaves the view nearly empty) and returns blockout geometry
// compatible with `clipPreviewRender`'s `options.mapProvider` / `resolveMapBlockout` seam.
// Missing/corrupt/empty files never throw out of the provider: callers get a structured result and
// fall back to the synthetic blockout.
const fs = require('fs');
const path = require('path');

const S3D2_MAGIC = 'S3D2';
const S3D1_MAGIC = 'S3D1';
// Sized for real CS2 maps with headroom while keeping a defensive ceiling against
// corrupt/oversized files. Validated local exports: de_dust2 ~4.4M vertices / 13.6M indices /
// 136 MiB; de_inferno ~8.4M vertices / 25.3M indices / 257 MiB; de_ancient ~6.7M / 24.1M /
// 219 MiB; de_cache ~3.6M / 9.1M / 103 MiB; de_nuke ~4.2M / 10.7M / 120 MiB.
const DEFAULT_MAX_FILE_BYTES = 1024 * 1024 * 1024;
const DEFAULT_MAX_VERTICES = 16000000;
const DEFAULT_MAX_INDICES = 64000000;
const DEFAULT_MAX_SAMPLE_TRIANGLES = 1200;
const MAX_SAMPLE_TRIANGLES_LIMIT = 4000;
const MAP_NAME_MAX_LENGTH = 64;
const MAP_NAME_PATTERN = /^[a-z0-9_-]+$/;
const COORD_LIMIT = 10000000;
const FALLBACK_LINEAR_COLOR = [148, 132, 99]; // light mockup color used by FragLight for S3D1

function failure(code, message, extra = {}) {
  return { ok: false, code, message, ...extra };
}

function normalizeMapName(raw) {
  if (typeof raw !== 'string') return { ok: false, code: 'invalid_map_name', mapName: null };
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return { ok: false, code: 'invalid_map_name', mapName: null };
  const last = trimmed.replace(/\\/g, '/').split('/').pop() || '';
  let name = last;
  if (name.endsWith('.vpk')) name = name.slice(0, -4);
  else if (name.endsWith('.bsp')) name = name.slice(0, -4);
  if (!name || name.length > MAP_NAME_MAX_LENGTH || name === '.' || name === '..' || !MAP_NAME_PATTERN.test(name)) {
    return { ok: false, code: 'invalid_map_name', mapName: null };
  }
  return { ok: true, code: null, mapName: name };
}

// Resolve a safe local path `<root>/<map>/map.bin`. Never escapes the root; accepts demo map
// names with a workshop/prefix path by taking the last component (like FragLight's safe_map).
function resolveMapPath(rawMap, { root = null } = {}) {
  if (typeof root !== 'string' || !root.trim()) {
    return failure('maps_root_missing', 'A local maps3d cache folder is required (no network fallback).', {
      status: 'unavailable',
      mapName: null,
      root: null,
      path: null,
      relativePath: null
    });
  }
  const normalized = normalizeMapName(rawMap);
  if (!normalized.ok) {
    return failure(normalized.code, `Invalid map name "${String(rawMap ?? '')}".`, {
      status: 'invalid',
      mapName: null,
      root: null,
      path: null,
      relativePath: null
    });
  }
  const rootPath = path.resolve(root);
  const relativePath = path.join(normalized.mapName, 'map.bin');
  const candidate = path.resolve(rootPath, relativePath);
  const rel = path.relative(rootPath, candidate);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return failure('unsafe_map_path', 'Resolved map path escaped the local cache folder.', {
      status: 'invalid',
      mapName: normalized.mapName,
      root: rootPath,
      path: null,
      relativePath: null
    });
  }
  return {
    ok: true,
    code: null,
    status: 'resolved',
    mapName: normalized.mapName,
    root: rootPath,
    path: candidate,
    relativePath
  };
}

function resolveMapFile(rawMap, { root = null } = {}) {
  const resolved = resolveMapPath(rawMap, { root });
  if (!resolved.ok) return resolved;
  let stat;
  try {
    stat = fs.statSync(resolved.path);
  } catch {
    return {
      ok: false,
      code: 'map_missing',
      message: `No cached map.bin for "${resolved.mapName}" under ${resolved.root}.`,
      status: 'missing',
      mapName: resolved.mapName,
      root: resolved.root,
      path: null,
      relativePath: resolved.relativePath
    };
  }
  if (!stat.isFile()) {
    return {
      ok: false,
      code: 'map_missing',
      message: `Cached map entry for "${resolved.mapName}" is not a file.`,
      status: 'missing',
      mapName: resolved.mapName,
      root: resolved.root,
      path: null,
      relativePath: resolved.relativePath
    };
  }
  return {
    ok: true,
    code: null,
    status: 'found',
    mapName: resolved.mapName,
    root: resolved.root,
    path: resolved.path,
    relativePath: resolved.relativePath,
    bytes: stat.size
  };
}

function typedView(buffer, byteOffset, length, Type) {
  const bytes = length * Type.BYTES_PER_ELEMENT;
  const absolute = buffer.byteOffset + byteOffset;
  if (absolute % Type.BYTES_PER_ELEMENT === 0) {
    return new Type(buffer.buffer, absolute, length);
  }
  const copy = Buffer.from(buffer.subarray(byteOffset, byteOffset + bytes));
  return new Type(copy.buffer, copy.byteOffset, length);
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round3 = value => Math.round(value * 1000) / 1000;

function linearToSrgbByte(linearByte) {
  const c = clamp(Number(linearByte) / 255, 0, 1);
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return clamp(Math.round(s * 255), 0, 255);
}

function rgbToHex(r, g, b) {
  const byte = v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${byte(r)}${byte(g)}${byte(b)}`;
}

function normalizeVector(x, y, z) {
  const len = Math.hypot(x, y, z);
  if (!Number.isFinite(len) || len < 1e-9) return null;
  return [x / len, y / len, z / len];
}

function faceNormal(p0, p1, p2) {
  const ux = p1[0] - p0[0];
  const uy = p1[1] - p0[1];
  const uz = p1[2] - p0[2];
  const vx = p2[0] - p0[0];
  const vy = p2[1] - p0[1];
  const vz = p2[2] - p0[2];
  return normalizeVector(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}

// Deterministic bounded sample of the largest triangles by 3D area (squared, to avoid sqrt).
// Real CS2 maps contain millions of tiny triangles; choosing the largest surfaces keeps walls,
// floors and silhouettes readable in the 1200-triangle blockout budget. Ties prefer the earlier
// triangle index; the returned triangle indices are sorted ascending for deterministic output.
function selectSampleTriangleIndices(positions, indices, totalTriangles, sampleCount) {
  if (sampleCount >= totalTriangles) return null; // caller uses every triangle in order
  const areaSq = triIndex => {
    const o = triIndex * 3;
    const a = indices[o] * 3;
    const b = indices[o + 1] * 3;
    const c = indices[o + 2] * 3;
    const ax = positions[a];
    const ay = positions[a + 1];
    const az = positions[a + 2];
    const ux = positions[b] - ax;
    const uy = positions[b + 1] - ay;
    const uz = positions[b + 2] - az;
    const vx = positions[c] - ax;
    const vy = positions[c + 1] - ay;
    const vz = positions[c + 2] - az;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    return cx * cx + cy * cy + cz * cz;
  };
  // Min-heap whose root is the worst kept candidate (smallest area, then largest triangle index).
  const heapArea = new Float64Array(sampleCount);
  const heapTri = new Uint32Array(sampleCount);
  const worse = (areaA, triA, areaB, triB) => areaA < areaB || (areaA === areaB && triA > triB);
  const siftDown = start => {
    let i = start;
    for (;;) {
      const left = i * 2 + 1;
      const right = left + 1;
      let worst = i;
      if (left < sampleCount && worse(heapArea[left], heapTri[left], heapArea[worst], heapTri[worst])) worst = left;
      if (right < sampleCount && worse(heapArea[right], heapTri[right], heapArea[worst], heapTri[worst])) worst = right;
      if (worst === i) break;
      const area = heapArea[i];
      heapArea[i] = heapArea[worst];
      heapArea[worst] = area;
      const tri = heapTri[i];
      heapTri[i] = heapTri[worst];
      heapTri[worst] = tri;
      i = worst;
    }
  };
  for (let t = 0; t < sampleCount; t++) {
    heapArea[t] = areaSq(t);
    heapTri[t] = t;
  }
  for (let i = (sampleCount >> 1) - 1; i >= 0; i--) siftDown(i);
  for (let t = sampleCount; t < totalTriangles; t++) {
    const area = areaSq(t);
    if (area > heapArea[0] || (area === heapArea[0] && t < heapTri[0])) {
      heapArea[0] = area;
      heapTri[0] = t;
      siftDown(0);
    }
  }
  return Array.from(heapTri).sort((a, b) => a - b);
}

function parseCompactMap(input, options = {}) {
  const maxFileBytes = Number(options.maxFileBytes) > 0 ? Number(options.maxFileBytes) : DEFAULT_MAX_FILE_BYTES;
  const maxVertices = Number(options.maxVertices) > 0 ? Number(options.maxVertices) : DEFAULT_MAX_VERTICES;
  const maxIndices = Number(options.maxIndices) > 0 ? Number(options.maxIndices) : DEFAULT_MAX_INDICES;
  const requestedSample = Number(options.maxTriangles) > 0 ? Math.trunc(Number(options.maxTriangles)) : DEFAULT_MAX_SAMPLE_TRIANGLES;
  const maxTriangles = clamp(requestedSample, 1, MAX_SAMPLE_TRIANGLES_LIMIT);

  let buffer;
  if (Buffer.isBuffer(input)) buffer = input;
  else if (input instanceof Uint8Array) buffer = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  else if (input instanceof ArrayBuffer) buffer = Buffer.from(input);
  else return failure('invalid_input', 'Map data must be a Buffer or Uint8Array.');

  if (buffer.length > maxFileBytes) {
    return failure('file_too_large', `Map file is ${buffer.length} bytes (limit ${maxFileBytes}).`);
  }
  if (buffer.length < 16) return failure('truncated_header', 'Map file is shorter than the 16-byte header.');
  const magic = buffer.toString('ascii', 0, 4);
  if (magic !== S3D2_MAGIC && magic !== S3D1_MAGIC) {
    return failure('invalid_magic', `Unknown map file magic "${magic}".`);
  }
  const vertexCount = buffer.readUInt32LE(4);
  const indexCount = buffer.readUInt32LE(8);
  if (vertexCount > maxVertices) {
    return failure('too_many_vertices', `Map has ${vertexCount} vertices (limit ${maxVertices}).`);
  }
  if (indexCount > maxIndices) {
    return failure('too_many_indices', `Map has ${indexCount} indices (limit ${maxIndices}).`);
  }
  if (vertexCount === 0 || indexCount === 0) return failure('empty_map', 'Map file has no geometry.');
  if (indexCount % 3 !== 0) {
    return failure('invalid_index_count', `Map index count ${indexCount} is not a multiple of 3.`);
  }
  const hasColors = magic === S3D2_MAGIC;
  const posOffset = 16;
  const nrmOffset = posOffset + vertexCount * 12;
  const colOffset = nrmOffset + vertexCount * 4;
  const idxOffset = colOffset + (hasColors ? vertexCount * 4 : 0);
  const need = idxOffset + indexCount * 4;
  if (!Number.isSafeInteger(need) || buffer.length < need) {
    return failure('truncated', `Map file is truncated (${buffer.length} bytes, expected ${need}).`);
  }

  const positions = typedView(buffer, posOffset, vertexCount * 3, Float32Array);
  const normals = typedView(buffer, nrmOffset, vertexCount * 4, Int8Array);
  const colors = hasColors ? typedView(buffer, colOffset, vertexCount * 4, Uint8Array) : null;
  const indices = typedView(buffer, idxOffset, indexCount, Uint32Array);

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let v = 0; v < vertexCount; v++) {
    const o = v * 3;
    const x = positions[o];
    const y = positions[o + 1];
    const z = positions[o + 2];
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(z) ||
      Math.abs(x) > COORD_LIMIT ||
      Math.abs(y) > COORD_LIMIT ||
      Math.abs(z) > COORD_LIMIT
    ) {
      return failure('invalid_position', `Map vertex ${v} has an invalid position.`);
    }
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  for (let k = 0; k < indexCount; k++) {
    if (indices[k] >= vertexCount) {
      return failure('invalid_index', `Map index ${k} (${indices[k]}) is out of range (${vertexCount} vertices).`);
    }
  }

  const totalTriangles = indexCount / 3;
  const sampleCount = Math.min(totalTriangles, maxTriangles);
  const selected = selectSampleTriangleIndices(positions, indices, totalTriangles, sampleCount);
  const triangles = new Array(sampleCount);
  for (let s = 0; s < sampleCount; s++) {
    const triIndex = selected ? selected[s] : s;
    const base = triIndex * 3;
    const ia = indices[base];
    const ib = indices[base + 1];
    const ic = indices[base + 2];
    const p0 = [round3(positions[ia * 3]), round3(positions[ia * 3 + 1]), round3(positions[ia * 3 + 2])];
    const p1 = [round3(positions[ib * 3]), round3(positions[ib * 3 + 1]), round3(positions[ib * 3 + 2])];
    const p2 = [round3(positions[ic * 3]), round3(positions[ic * 3 + 1]), round3(positions[ic * 3 + 2])];

    let nx = normals[ia * 4] + normals[ib * 4] + normals[ic * 4];
    let ny = normals[ia * 4 + 1] + normals[ib * 4 + 1] + normals[ic * 4 + 1];
    let nz = normals[ia * 4 + 2] + normals[ib * 4 + 2] + normals[ic * 4 + 2];
    let normal = normalizeVector(nx, ny, nz) || faceNormal(p0, p1, p2) || [0, 0, 1];
    normal = [round3(normal[0]), round3(normal[1]), round3(normal[2])];

    let linearR;
    let linearG;
    let linearB;
    if (colors) {
      linearR = (colors[ia * 4] + colors[ib * 4] + colors[ic * 4]) / 3;
      linearG = (colors[ia * 4 + 1] + colors[ib * 4 + 1] + colors[ic * 4 + 1]) / 3;
      linearB = (colors[ia * 4 + 2] + colors[ib * 4 + 2] + colors[ic * 4 + 2]) / 3;
    } else {
      linearR = FALLBACK_LINEAR_COLOR[0];
      linearG = FALLBACK_LINEAR_COLOR[1];
      linearB = FALLBACK_LINEAR_COLOR[2];
    }
    const color = rgbToHex(linearToSrgbByte(linearR), linearToSrgbByte(linearG), linearToSrgbByte(linearB));
    triangles[s] = { points: [p0, p1, p2], color, normal };
  }

  const snap = 64;
  const boundX0 = Math.floor(minX / snap) * snap;
  const boundX1 = Math.ceil(maxX / snap) * snap;
  const boundY0 = Math.floor(minY / snap) * snap;
  const boundY1 = Math.ceil(maxY / snap) * snap;
  const bounds = {
    min: [round3(minX), round3(minY), round3(minZ)],
    max: [round3(maxX), round3(maxY), round3(maxZ)]
  };
  const stats = {
    format: magic,
    vertices: vertexCount,
    indices: indexCount,
    triangles: totalTriangles,
    renderedTriangles: sampleCount,
    sampled: totalTriangles > sampleCount,
    sampleStrategy: selected ? 'largest-area' : 'all',
    hasColors,
    bytes: buffer.length,
    bounds,
    minX: bounds.min[0],
    minY: bounds.min[1],
    minZ: bounds.min[2],
    maxX: bounds.max[0],
    maxY: bounds.max[1],
    maxZ: bounds.max[2],
    x0: boundX0 === boundX1 ? boundX0 - snap / 2 : boundX0,
    x1: boundX0 === boundX1 ? boundX1 + snap / 2 : boundX1,
    y0: boundY0 === boundY1 ? boundY0 - snap / 2 : boundY0,
    y1: boundY0 === boundY1 ? boundY1 + snap / 2 : boundY1
  };

  return {
    ok: true,
    code: null,
    format: magic,
    vertexCount,
    indexCount,
    triangleCount: totalTriangles,
    hasColors,
    bounds,
    positions,
    normals,
    colors,
    indices,
    triangles,
    stats
  };
}

function blockoutFromParsed(parsed, mapName) {
  return {
    kind: 'local-mesh',
    label: `Local map mesh (${parsed.format})`,
    mapName,
    format: parsed.format,
    stats: { mapSource: 'local-mesh', mapName, ...parsed.stats },
    walls: [],
    triangles: parsed.triangles
  };
}

// Load + validate a cached map for the preview. Never throws for missing/corrupt files; returns
// `{ ok, status, code, message, mapName, blockout }` where `status` is one of
// `loaded | missing | invalid | empty | unavailable`.
function loadLocalMapBlockout({
  mapName,
  mapsRoot = null,
  maxFileBytes = DEFAULT_MAX_FILE_BYTES,
  maxVertices = DEFAULT_MAX_VERTICES,
  maxIndices = DEFAULT_MAX_INDICES,
  maxTriangles = DEFAULT_MAX_SAMPLE_TRIANGLES
} = {}) {
  const resolved = resolveMapFile(mapName, { root: mapsRoot });
  if (!resolved.ok) {
    return {
      ok: false,
      status: resolved.status || 'invalid',
      code: resolved.code || 'map_unavailable',
      message: resolved.message || 'Map cache unavailable.',
      mapName: resolved.mapName ?? null,
      blockout: null
    };
  }
  let buffer;
  try {
    const stat = fs.statSync(resolved.path);
    if (stat.size > maxFileBytes) {
      return {
        ok: false,
        status: 'invalid',
        code: 'file_too_large',
        message: `Cached map.bin for "${resolved.mapName}" is ${stat.size} bytes (limit ${maxFileBytes}).`,
        mapName: resolved.mapName,
        blockout: null
      };
    }
    buffer = fs.readFileSync(resolved.path);
  } catch (error) {
    const missing = error && error.code === 'ENOENT';
    return {
      ok: false,
      status: missing ? 'missing' : 'invalid',
      code: missing ? 'map_missing' : 'read_failed',
      message: `Could not read cached map.bin for "${resolved.mapName}": ${error?.message || String(error)}`,
      mapName: resolved.mapName,
      blockout: null
    };
  }
  const parsed = parseCompactMap(buffer, { maxFileBytes, maxVertices, maxIndices, maxTriangles });
  if (!parsed.ok) {
    return {
      ok: false,
      status: parsed.code === 'empty_map' ? 'empty' : 'invalid',
      code: parsed.code,
      message: parsed.message,
      mapName: resolved.mapName,
      blockout: null
    };
  }
  const blockout = blockoutFromParsed(parsed, resolved.mapName);
  return {
    ok: true,
    status: 'loaded',
    code: null,
    message: '',
    mapName: resolved.mapName,
    format: parsed.format,
    stats: blockout.stats,
    blockout
  };
}

// Optional provider object for `ClipPreviewRender.resolveMapBlockout`/`renderFrames`
// (`options.mapProvider`): resolves the plan's map locally and returns its blockout or null.
function createLocalMapProvider(options = {}) {
  return {
    resolve(plan) {
      const mapName = typeof plan?.map === 'string' ? plan.map : '';
      const result = loadLocalMapBlockout({ ...options, mapName });
      return result.ok ? result.blockout : null;
    }
  };
}

module.exports = {
  S3D2_MAGIC,
  S3D1_MAGIC,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_VERTICES,
  DEFAULT_MAX_INDICES,
  DEFAULT_MAX_SAMPLE_TRIANGLES,
  MAX_SAMPLE_TRIANGLES_LIMIT,
  normalizeMapName,
  resolveMapPath,
  resolveMapFile,
  parseCompactMap,
  selectSampleTriangleIndices,
  loadLocalMapBlockout,
  createLocalMapProvider,
  linearToSrgbByte,
  rgbToHex
};
