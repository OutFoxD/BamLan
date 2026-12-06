/**
 * A model's triangles made small enough for the 3D preview: positions as 16-bit steps of
 * the bounding box (6 bytes a vertex instead of 12), triangles that collapse at that
 * resolution dropped. Very big meshes get a coarser grid until they fit. Pure;
 * `npm run test:models`.
 */

export type Vec3 = [number, number, number];

export interface Bounds {
  min: Vec3;
  max: Vec3;
}

export function boundsOf(t: Float32Array): Bounds {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = t[i + k];
      if (!Number.isFinite(v)) continue;
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  if (!Number.isFinite(min[0])) throw new Error('The model has no usable triangles.');
  return { min, max };
}

export interface PreviewMesh {
  /** 9 values per triangle: x, y, z of each corner in grid steps. */
  q: Uint16Array;
  /** Position = min + q * cell, per axis (mm). */
  min: Vec3;
  cell: Vec3;
  /** Model size, mm. */
  size: Vec3;
  triangles: number;
  /** Triangles in the file. */
  source: number;
}

export function quantize(t: Float32Array, maxTriangles = 400_000): PreviewMesh {
  const { min, max } = boundsOf(t);
  const size: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const source = Math.floor(t.length / 9);
  let levels = 65535;
  for (;;) {
    const cell = size.map((s) => Math.max(s, 1e-6) / levels) as Vec3;
    const inv = cell.map((c) => 1 / c);
    const out = new Uint16Array(source * 9);
    let n = 0;
    const q = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < source; i++) {
      let ok = true;
      for (let k = 0; k < 9; k++) {
        const v = t[i * 9 + k];
        if (!Number.isFinite(v)) {
          ok = false;
          break;
        }
        const a = k % 3;
        q[k] = Math.min(levels, Math.max(0, Math.round((v - min[a]) * inv[a])));
      }
      if (!ok) continue;
      const ab = q[0] === q[3] && q[1] === q[4] && q[2] === q[5];
      const bc = q[3] === q[6] && q[4] === q[7] && q[5] === q[8];
      const ca = q[6] === q[0] && q[7] === q[1] && q[8] === q[2];
      if (ab || bc || ca) continue;
      for (let k = 0; k < 9; k++) out[n++] = q[k];
    }
    const triangles = n / 9;
    if (triangles <= maxTriangles || levels <= 256) {
      return { q: out.slice(0, n), min, cell, size, triangles, source };
    }
    levels = levels > 1024 ? 1024 : levels / 2;
  }
}
