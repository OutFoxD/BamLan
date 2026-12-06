/**
 * Model files as triangles: STL (binary or ASCII) and 3MF (meshes from every .model part,
 * components and build items with their transforms), as one "triangle soup" (9 floats per
 * triangle). The slicer gets a binary STL; the 3D preview and thumbnails use the soup. Also
 * spots a 3MF that is already sliced (Metadata/plate_N.gcode) and for which printer. Pure;
 * regex-based XML reading is enough for 3MF meshes. `npm run test:slicer`, `test:models`.
 */
import { strFromU8, unzipSync } from 'fflate';

type Mat = number[]; // 3MF 4x3, row-major: m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32
const IDENTITY: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function mul(a: Mat, b: Mat): Mat {
  // Apply a, then b (points are row vectors: p * A * B).
  const r: Mat = new Array(12).fill(0);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 3; j++) {
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j] + (i === 3 ? b[9 + j] : 0);
    }
  return r;
}

const parseMat = (s: string | undefined): Mat => {
  if (!s) return IDENTITY;
  const v = s.trim().split(/\s+/).map(Number);
  return v.length === 12 && v.every(Number.isFinite) ? v : IDENTITY;
};

const attr = (tag: string, name: string) => {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag);
  return m ? m[1] : undefined;
};

interface Obj {
  vertices?: Float32Array;
  triangles?: Uint32Array;
  components: { path?: string; id: string; m: Mat }[];
}

function parseModel(xml: string): Map<string, Obj> {
  const objects = new Map<string, Obj>();
  const objRe = /<object\b([^>]*)>([\s\S]*?)<\/object>/g;
  for (let m; (m = objRe.exec(xml)); ) {
    const id = attr(m[1], 'id');
    if (!id) continue;
    const body = m[2];
    const obj: Obj = { components: [] };
    const vs: number[] = [];
    const vRe = /<vertex\b([^>]*)\/?>/g;
    for (let v; (v = vRe.exec(body)); ) vs.push(Number(attr(v[1], 'x')), Number(attr(v[1], 'y')), Number(attr(v[1], 'z')));
    if (vs.length) {
      obj.vertices = Float32Array.from(vs);
      const ts: number[] = [];
      const tRe = /<triangle\b([^>]*)\/?>/g;
      for (let t; (t = tRe.exec(body)); ) ts.push(Number(attr(t[1], 'v1')), Number(attr(t[1], 'v2')), Number(attr(t[1], 'v3')));
      obj.triangles = Uint32Array.from(ts);
    }
    const cRe = /<component\b([^>]*)\/?>/g;
    for (let c; (c = cRe.exec(body)); ) {
      const oid = attr(c[1], 'objectid');
      if (oid) obj.components.push({ id: oid, path: attr(c[1], 'p:path'), m: parseMat(attr(c[1], 'transform')) });
    }
    objects.set(id, obj);
  }
  return objects;
}

function binaryStl(tris: Float32Array): Uint8Array {
  const n = tris.length / 9;
  const out = new Uint8Array(84 + n * 50);
  const v = new DataView(out.buffer);
  v.setUint32(80, n, true);
  for (let i = 0; i < n; i++) {
    const o = 84 + i * 50;
    for (let k = 0; k < 9; k++) v.setFloat32(o + 12 + k * 4, tris[i * 9 + k], true);
  }
  return out;
}

/** A Float32Array that grows as triangles are added. */
class Soup {
  private a = new Float32Array(9 * 1024);
  n = 0;
  push(x: number, y: number, z: number) {
    if (this.n + 3 > this.a.length) {
      const b = new Float32Array(this.a.length * 2);
      b.set(this.a);
      this.a = b;
    }
    this.a[this.n++] = x;
    this.a[this.n++] = y;
    this.a[this.n++] = z;
  }
  done = () => this.a.slice(0, this.n - (this.n % 9));
}

/** The meshes of a 3MF as one binary STL, placed as the 3MF's build says. */
export function stlFrom3mf(bytes: Uint8Array): Uint8Array {
  return binaryStl(trianglesFrom3mf(bytes));
}

/** True for a binary STL (its size matches the triangle count in its header). */
export function isBinaryStl(bytes: Uint8Array): boolean {
  if (bytes.length < 84) return false;
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true);
  return 84 + n * 50 === bytes.length || (84 + n * 50 <= bytes.length && !/^\s*solid\b[\s\S]{0,400}facet/i.test(strFromU8(bytes.subarray(0, 512), true)));
}

/** The triangles of an STL, binary or ASCII. */
export function trianglesFromStl(bytes: Uint8Array): Float32Array {
  if (isBinaryStl(bytes)) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = Math.min(v.getUint32(80, true), Math.floor((bytes.length - 84) / 50));
    const out = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) {
      const o = 84 + i * 50 + 12;
      for (let k = 0; k < 9; k++) out[i * 9 + k] = v.getFloat32(o + k * 4, true);
    }
    return out;
  }
  const text = strFromU8(bytes, true);
  const soup = new Soup();
  const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
  for (let m; (m = re.exec(text)); ) soup.push(Number(m[1]), Number(m[2]), Number(m[3]));
  const out = soup.done();
  if (!out.length) throw new Error('No triangles in this STL.');
  return out;
}

/** The triangles of a 3MF, placed as its build says. */
export function trianglesFrom3mf(bytes: Uint8Array): Float32Array {
  const files = unzipSync(bytes, { filter: (f) => f.name.toLowerCase().endsWith('.model') });
  const models = new Map<string, Map<string, Obj>>();
  for (const [name, data] of Object.entries(files)) models.set('/' + name.replace(/^\//, ''), parseModel(strFromU8(data)));
  const rootPath = [...models.keys()].find((p) => /^\/3D\/3dmodel\.model$/i.test(p)) ?? [...models.keys()][0];
  if (!rootPath) throw new Error('The 3MF has no model in it.');
  const rootXml = strFromU8(files[rootPath.slice(1)]);
  const tris = new Soup();
  const emit = (path: string, id: string, m: Mat, depth: number) => {
    const obj = models.get(path)?.get(id);
    if (!obj || depth > 8) return;
    if (obj.vertices && obj.triangles) {
      const vs = obj.vertices;
      const ts = obj.triangles;
      for (let i = 0; i < ts.length; i++) {
        const k = ts[i] * 3;
        const x = vs[k];
        const y = vs[k + 1];
        const z = vs[k + 2];
        tris.push(
          x * m[0] + y * m[3] + z * m[6] + m[9],
          x * m[1] + y * m[4] + z * m[7] + m[10],
          x * m[2] + y * m[5] + z * m[8] + m[11],
        );
      }
    }
    for (const c of obj.components) emit(c.path ?? path, c.id, mul(c.m, m), depth + 1);
  };
  const itemRe = /<item\b([^>]*)\/?>/g;
  let items = 0;
  for (let it; (it = itemRe.exec(rootXml)); ) {
    const id = attr(it[1], 'objectid');
    if (!id) continue;
    items++;
    emit(attr(it[1], 'p:path') ?? rootPath, id, parseMat(attr(it[1], 'transform')), 0);
  }
  if (!items) for (const id of models.get(rootPath)!.keys()) emit(rootPath, id, IDENTITY, 0);
  const out = tris.done();
  if (!out.length) throw new Error('The 3MF has no mesh in it.');
  return out;
}

/** A 3MF that's already sliced: its plates and the printer it was sliced for. */
export function slicedInfo(bytes: Uint8Array): { plates: number; printerModelId: string | null } | null {
  let plates = 0;
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (/^Metadata\/plate_\d+\.gcode$/.test(f.name)) plates++;
      return f.name === 'Metadata/slice_info.config';
    },
  });
  if (!plates) return null;
  const config = files['Metadata/slice_info.config'] ? strFromU8(files['Metadata/slice_info.config']) : '';
  const id = /key="printer_model_id"\s+value="([^"]*)"/.exec(config);
  return { plates, printerModelId: id ? id[1] : null };
}

/** The triangles of an STL or 3MF, or an explanation why not. */
export function trianglesFor(name: string, bytes: Uint8Array): Float32Array {
  const n = name.toLowerCase();
  if (n.endsWith('.stl')) return trianglesFromStl(bytes);
  if (n.endsWith('.3mf')) return trianglesFrom3mf(bytes);
  throw new Error('Only STL and 3MF files have a 3D preview.');
}

/** STL bytes for any model we can slice, or an explanation why not. */
export function stlFor(name: string, bytes: Uint8Array): Uint8Array {
  const n = name.toLowerCase();
  if (n.endsWith('.stl')) return bytes;
  if (n.endsWith('.3mf')) return stlFrom3mf(bytes);
  throw new Error('Only STL and 3MF files can be sliced here.');
}
