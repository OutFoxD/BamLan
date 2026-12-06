/**
 * Thumbnails for the models list. Many files carry their own picture: 3MF projects from
 * Bambu Studio / PrusaSlicer (Metadata/plate_1.png, thumbnail.png), G-code from PrusaSlicer,
 * EasyPrint and Bambu Studio ("; thumbnail begin" comments) and binary G-code (thumbnail
 * blocks). For the rest (STL, 3MF without a picture) a small software renderer draws the
 * mesh: one PNG with its silhouette (white, tinted in the app's colour when shown) and one
 * with the shading (black, drawn on top), so the thumbnail follows the theme. Pure;
 * `npm run test:models`.
 */
import { strFromU8, unzipSync, zlibSync } from 'fflate';

import { base64ToBytes } from '../base64';
import { boundsOf } from './preview';

export interface EmbeddedThumb {
  bytes: Uint8Array;
  ext: 'png' | 'jpg';
}

const kindOf = (b: Uint8Array): EmbeddedThumb['ext'] | null =>
  b[0] === 0x89 && b[1] === 0x50 ? 'png' : b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : null;

/** A 3MF's own picture: plate_1.png (Bambu), thumbnail.png (3MF standard, PrusaSlicer). */
export function thumbFrom3mf(bytes: Uint8Array): EmbeddedThumb | null {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => /^\/?metadata\/[^/]+\.(png|jpe?g)$/i.test(f.name) && !/(pick|top)_\d|_small|no_light/i.test(f.name),
    });
  } catch {
    return null;
  }
  const names = Object.keys(files);
  const rank = (n: string) =>
    /\/plate_1\.png$/i.test(n) ? 0 : /\/thumbnail\.png$/i.test(n) ? 1 : /\/plate_\d+\.png$/i.test(n) ? 2 : 3;
  names.sort((a, b) => rank(a) - rank(b) || files[b].length - files[a].length);
  for (const n of names) {
    const ext = kindOf(files[n]);
    if (ext) return { bytes: files[n], ext };
  }
  return null;
}

/** The biggest PNG or JPG thumbnail in a G-code file's comments (QOI ones are skipped). */
export function thumbFromGcode(text: string): EmbeddedThumb | null {
  const re = /^; ?thumbnail(_PNG|_JPG|_QOI)? begin (\d+)x(\d+)[^\n]*\n([\s\S]*?)^; ?thumbnail(?:_PNG|_JPG|_QOI)? end/gim;
  let best: { w: number; data: string } | null = null;
  for (let m; (m = re.exec(text)); ) {
    if (/qoi/i.test(m[1] ?? '')) continue;
    const w = Number(m[2]);
    if (best && w <= best.w) continue;
    best = { w, data: m[4].replace(/^; ?/gm, '').replace(/\s+/g, '') };
  }
  if (!best) return null;
  try {
    const bytes = base64ToBytes(best.data);
    const ext = kindOf(bytes);
    return ext ? { bytes, ext } : null;
  } catch {
    return null;
  }
}

/** The biggest PNG or JPG thumbnail block of a binary G-code (.bgcode) file. */
export function thumbFromBgcode(b: Uint8Array): EmbeddedThumb | null {
  if (b.length < 10 || strFromU8(b.subarray(0, 4), true) !== 'GCDE') return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const checksum = v.getUint16(8, true) === 1 ? 4 : 0;
  let o = 10;
  let best: { w: number; bytes: Uint8Array } | null = null;
  while (o + 8 <= b.length) {
    const type = v.getUint16(o, true);
    const compression = v.getUint16(o + 2, true);
    const size = v.getUint32(o + 4, true);
    let head = 8;
    let dataSize = size;
    if (compression !== 0) {
      if (o + 12 > b.length) break;
      dataSize = v.getUint32(o + 8, true);
      head = 12;
    }
    const params = type === 5 ? 6 : 2;
    const data = o + head + params;
    if (type === 1) break; // G-code blocks follow the thumbnails
    if (type === 5 && compression === 0 && data + dataSize <= b.length) {
      const format = v.getUint16(o + head, true);
      const w = v.getUint16(o + head + 2, true);
      if (format <= 1 && (!best || w > best.w)) best = { w, bytes: b.slice(data, data + dataSize) };
    }
    o = data + dataSize + checksum;
  }
  if (!best) return null;
  const ext = kindOf(best.bytes);
  return ext ? { bytes: best.bytes, ext } : null;
}

// ---------------------------------------------------------------------------
// Drawing a mesh

/** Seen from the front left and above, like a slicer's first view. */
const YAW = (-35 * Math.PI) / 180;
const PITCH = (28 * Math.PI) / 180;
const SS = 2; // samples per pixel side

export interface Shading {
  size: number;
  /** Coverage, 0..255 per pixel. */
  alpha: Uint8Array;
  /** How much darker than full light, 0..255 per pixel (already times coverage). */
  dark: Uint8Array;
}

/**
 * Draws the triangles into a size x size picture. `pause` is awaited between batches of
 * triangles, so the JS thread can draw the UI in between.
 */
export async function renderShading(t: Float32Array, size: number, pause?: () => Promise<void>): Promise<Shading> {
  const { min, max } = boundsOf(t);
  const cx = (min[0] + max[0]) / 2;
  const cy = (min[1] + max[1]) / 2;
  const cz = (min[2] + max[2]) / 2;
  const cY = Math.cos(YAW);
  const sY = Math.sin(YAW);
  const cP = Math.cos(PITCH);
  const sP = Math.sin(PITCH);
  const n = Math.floor(t.length / 9);
  // Screen x right, y up, d away from the viewer.
  const p = new Float32Array(n * 9);
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < n * 3; i++) {
    const x = t[i * 3] - cx;
    const y = t[i * 3 + 1] - cy;
    const z = t[i * 3 + 2] - cz;
    const rx = x * cY - y * sY;
    const ry = x * sY + y * cY;
    const sx = rx;
    const sy = ry * sP + z * cP;
    const d = ry * cP - z * sP;
    p[i * 3] = sx;
    p[i * 3 + 1] = sy;
    p[i * 3 + 2] = d;
    if (Number.isFinite(sx) && Number.isFinite(sy)) {
      if (sx < x0) x0 = sx;
      if (sx > x1) x1 = sx;
      if (sy < y0) y0 = sy;
      if (sy > y1) y1 = sy;
    }
  }
  const W = size * SS;
  const scale = (W * 0.86) / Math.max(x1 - x0, y1 - y0, 1e-6);
  const ox = W / 2 - ((x0 + x1) / 2) * scale;
  const oy = W / 2 + ((y0 + y1) / 2) * scale;
  const zbuf = new Float32Array(W * W).fill(Infinity);
  const shade = new Float32Array(W * W);
  // Key light from the upper left, a weaker fill from the right; both sides of a face lit.
  const L1 = norm([-0.45, 0.75, -0.5]);
  const L2 = norm([0.8, 0.1, -0.6]);
  const BATCH = 40000;
  for (let i = 0; i < n; i++) {
    if (pause && i > 0 && i % BATCH === 0) await pause();
    const o = i * 9;
    const ax = p[o] * scale + ox;
    const ay = oy - p[o + 1] * scale;
    const bx = p[o + 3] * scale + ox;
    const by = oy - p[o + 4] * scale;
    const qx = p[o + 6] * scale + ox;
    const qy = oy - p[o + 7] * scale;
    const ad = p[o + 2];
    const bd = p[o + 5];
    const qd = p[o + 8];
    // normal in screen space (x, y up, d)
    const ux = p[o + 3] - p[o];
    const uy = p[o + 4] - p[o + 1];
    const ud = bd - ad;
    const vx = p[o + 6] - p[o];
    const vy = p[o + 7] - p[o + 1];
    const vd = qd - ad;
    let nx = uy * vd - ud * vy;
    let ny = ud * vx - ux * vd;
    let nd = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nd);
    if (!(len > 0)) continue;
    nx /= len;
    ny /= len;
    nd /= len;
    const s = Math.min(
      1,
      0.3 + 0.62 * Math.abs(nx * L1[0] + ny * L1[1] + nd * L1[2]) + 0.18 * Math.abs(nx * L2[0] + ny * L2[1] + nd * L2[2]),
    );
    const area = (bx - ax) * (qy - ay) - (by - ay) * (qx - ax);
    if (area === 0 || !Number.isFinite(area)) continue;
    const minX = Math.max(0, Math.floor(Math.min(ax, bx, qx)));
    const maxX = Math.min(W - 1, Math.ceil(Math.max(ax, bx, qx)));
    const minY = Math.max(0, Math.floor(Math.min(ay, by, qy)));
    const maxY = Math.min(W - 1, Math.ceil(Math.max(ay, by, qy)));
    const inv = 1 / area;
    for (let yy = minY; yy <= maxY; yy++) {
      const py = yy + 0.5;
      for (let xx = minX; xx <= maxX; xx++) {
        const px = xx + 0.5;
        const w0 = ((bx - px) * (qy - py) - (by - py) * (qx - px)) * inv;
        const w1 = ((qx - px) * (ay - py) - (qy - py) * (ax - px)) * inv;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const d = w0 * ad + w1 * bd + w2 * qd;
        const k = yy * W + xx;
        if (d < zbuf[k]) {
          zbuf[k] = d;
          shade[k] = s;
        }
      }
    }
  }
  const alpha = new Uint8Array(size * size);
  const dark = new Uint8Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let covered = 0;
      let sum = 0;
      for (let j = 0; j < SS; j++)
        for (let i = 0; i < SS; i++) {
          const k = (y * SS + j) * W + x * SS + i;
          if (zbuf[k] !== Infinity) {
            covered++;
            sum += shade[k];
          }
        }
      if (!covered) continue;
      const a = covered / (SS * SS);
      alpha[y * size + x] = Math.round(a * 255);
      dark[y * size + x] = Math.round(a * (1 - sum / covered) * 0.85 * 255);
    }
  return { size, alpha, dark };
}

function norm(v: number[]) {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** The two PNGs of a drawn thumbnail: silhouette (white) and shading (black). */
export function shadingPngs(s: Shading): { mask: Uint8Array; shade: Uint8Array } {
  const n = s.size * s.size;
  const mask = new Uint8Array(n * 4);
  const shade = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    mask[i * 4] = mask[i * 4 + 1] = mask[i * 4 + 2] = 255;
    mask[i * 4 + 3] = s.alpha[i];
    shade[i * 4 + 3] = s.dark[i];
  }
  return { mask: encodePng(s.size, s.size, mask), shade: encodePng(s.size, s.size, shade) };
}

// ---------------------------------------------------------------------------
// PNG

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** An 8-bit RGBA PNG. */
export function encodePng(w: number, h: number, rgba: Uint8Array): Uint8Array {
  const raw = new Uint8Array((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  const ihdr = new Uint8Array(13);
  const hv = new DataView(ihdr.buffer);
  hv.setUint32(0, w);
  hv.setUint32(4, h);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const chunks = [chunk('IHDR', ihdr), chunk('IDAT', zlibSync(raw, { level: 6 })), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(8 + chunks.reduce((a, c) => a + c.length, 0));
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let o = 8;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
