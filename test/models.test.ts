/**
 * Model files for the preview and thumbnails: STL (binary, ASCII, binary with a "solid"
 * header) and 3MF as triangles, the preview's 16-bit mesh, the thumbnail renderer and PNG
 * encoder, pictures built into 3MF, G-code and bgcode files, base64. Then the WebGL viewer
 * page in Chromium (SwiftShader), if Playwright is installed.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import zlib from 'node:zlib';

import { strToU8, zipSync } from 'fflate';

import { base64ToBytes, bytesToBase64 } from '../src/lib/base64';
import { quantize } from '../src/lib/models/preview';
import { encodePng, renderShading, shadingPngs, thumbFrom3mf, thumbFromBgcode, thumbFromGcode } from '../src/lib/models/thumbnail';
import { redirectSystemPath } from '../src/app/+native-intent';
import { viewerPage } from '../src/lib/models/viewerPage';
import { stlFor, trianglesFrom3mf, trianglesFromStl } from '../src/lib/slicer/mesh';

const PW = '/opt/npm-tools/node_modules/playwright/index.mjs';
let passed = 0;
const ok = (name: string) => {
  passed++;
  console.log(`  ✓ ${name}`);
};

// A 20 mm cube, 12 triangles.
const V = [
  [0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0],
  [0, 0, 20], [20, 0, 20], [20, 20, 20], [0, 20, 20],
];
const F = [
  [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
  [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
];
const cube = Float32Array.from(F.flatMap((f) => f.flatMap((i) => V[i])));

function binaryStl(t: Float32Array, header = 'bamlan test'): Uint8Array {
  const n = t.length / 9;
  const out = new Uint8Array(84 + n * 50);
  out.set(strToU8(header).subarray(0, 80));
  const v = new DataView(out.buffer);
  v.setUint32(80, n, true);
  for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) v.setFloat32(84 + i * 50 + 12 + k * 4, t[i * 9 + k], true);
  return out;
}
const asciiStl = () =>
  strToU8(
    'solid cube\n' +
      F.map((f) => `  facet normal 0 0 0\n    outer loop\n${f.map((i) => `      vertex ${V[i].join(' ')}\n`).join('')}    endloop\n  endfacet\n`).join('') +
      'endsolid cube\n',
  );
const model3mf = (extra: Record<string, Uint8Array> = {}) =>
  zipSync({
    '3D/3dmodel.model': strToU8(
      `<?xml version="1.0"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>` +
        `<object id="1" type="model"><mesh><vertices>${V.map((v) => `<vertex x="${v[0]}" y="${v[1]}" z="${v[2]}"/>`).join('')}</vertices>` +
        `<triangles>${F.map((f) => `<triangle v1="${f[0]}" v2="${f[1]}" v3="${f[2]}"/>`).join('')}</triangles></mesh></object>` +
        `</resources><build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 100 50 0"/></build></model>`,
    ),
    ...extra,
  });

function png(w: number, h: number, seed: number) {
  const rgba = new Uint8Array(w * h * 4).map((_, i) => (i * seed) & 255);
  return encodePng(w, h, rgba);
}

async function main() {
  // ---- triangles
  const bin = trianglesFromStl(binaryStl(cube));
  assert.equal(bin.length, 108);
  assert.deepEqual(Array.from(bin), Array.from(cube));
  const solidHeader = trianglesFromStl(binaryStl(cube, 'solid exported by some CAD program'));
  assert.equal(solidHeader.length, 108, 'binary STL whose header starts with "solid"');
  const ascii = trianglesFromStl(asciiStl());
  assert.deepEqual(Array.from(ascii), Array.from(cube));
  const m3 = trianglesFrom3mf(model3mf());
  assert.equal(m3.length, 108);
  assert.equal(Math.min(...Array.from(m3).filter((_, i) => i % 3 === 0)), 100, '3MF build transform applied');
  assert.equal(stlFor('cube.3mf', model3mf()).length, 84 + 12 * 50, 'slicer still gets a binary STL');
  ok('STL (binary, ASCII, "solid" header) and 3MF as triangles');

  // ---- preview mesh
  const withJunk = Float32Array.from([...cube, 5, 5, 5, 5, 5, 5, 9, 9, 9, NaN, 0, 0, 1, 1, 1, 2, 2, 2]);
  const q = quantize(withJunk);
  assert.equal(q.triangles, 12, 'degenerate and NaN triangles dropped');
  assert.equal(q.source, 14);
  assert.deepEqual(q.size, [20, 20, 20]);
  for (let i = 0; i < 108; i++) assert.ok(Math.abs(q.min[i % 3] + q.q[i] * q.cell[i % 3] - cube[i]) < 1e-3);
  // Many tiny triangles (0.01 mm, like a scan) get a coarser grid, where they collapse.
  const strip: number[] = [];
  for (let i = 0; i < 3000; i++) {
    const x = (i % 60) * 0.33 + 0.1;
    const y = Math.floor(i / 60) * 0.39 + 0.1;
    strip.push(x, y, 20, x + 0.01, y, 20, x, y + 0.01, 20);
  }
  strip.push(...cube);
  const coarse = quantize(Float32Array.from(strip), 1000);
  assert.ok(coarse.triangles <= 1000, `coarse: ${coarse.triangles}`);
  assert.ok(coarse.triangles >= 12);
  ok('preview mesh: 16-bit grid, junk dropped, big meshes simplified');

  // ---- thumbnail drawing
  const s = await renderShading(cube, 64, () => Promise.resolve());
  assert.equal(s.alpha[32 * 64 + 32], 255, 'centre covered');
  for (const k of [0, 63, 63 * 64, 64 * 64 - 1]) assert.equal(s.alpha[k], 0, 'corners empty');
  const levels = new Set<number>();
  for (let i = 0; i < s.alpha.length; i++) if (s.alpha[i] === 255) levels.add(s.dark[i]);
  assert.ok(levels.size >= 3, `three faces shaded differently: ${[...levels]}`);
  const covered = s.alpha.filter((a) => a > 0).length;
  assert.ok(covered > 64 * 64 * 0.35 && covered < 64 * 64 * 0.8, `coverage ${covered}`);
  ok('thumbnail drawing: three shaded faces, centred, transparent around');

  // ---- PNG
  const { mask, shade } = shadingPngs(s);
  for (const p of [mask, shade]) {
    assert.deepEqual(Array.from(p.subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const dv = new DataView(p.buffer, p.byteOffset);
    assert.equal(dv.getUint32(16), 64);
    let o = 8;
    let idat = Buffer.alloc(0);
    while (o < p.length) {
      const len = dv.getUint32(o);
      const type = Buffer.from(p.subarray(o + 4, o + 8)).toString('latin1');
      const crc = zlib.crc32(p.subarray(o + 4, o + 8 + len));
      assert.equal(dv.getUint32(o + 8 + len), crc, `${type} CRC`);
      if (type === 'IDAT') idat = Buffer.concat([idat, Buffer.from(p.subarray(o + 8, o + 8 + len))]);
      o += 12 + len;
    }
    const raw = zlib.inflateSync(idat);
    assert.equal(raw.length, (64 * 4 + 1) * 64);
  }
  // the alpha channel round-trips
  const idatAt = (p: Uint8Array) => {
    const dv = new DataView(p.buffer, p.byteOffset);
    let o = 8;
    while (o < p.length) {
      const len = dv.getUint32(o);
      if (Buffer.from(p.subarray(o + 4, o + 8)).toString('latin1') === 'IDAT') return zlib.inflateSync(p.subarray(o + 8, o + 8 + len));
      o += 12 + len;
    }
    throw new Error('no IDAT');
  };
  const rows = idatAt(mask);
  assert.equal(rows[32 * (64 * 4 + 1) + 1 + 32 * 4 + 3], s.alpha[32 * 64 + 32]);
  ok('PNG: valid chunks and CRCs, pixels round-trip');

  // ---- pictures inside files
  const big = png(32, 32, 7);
  const small = png(16, 16, 3);
  assert.deepEqual(thumbFrom3mf(model3mf({ 'Metadata/plate_1.png': big, 'Metadata/pick_1.png': small }))?.bytes, big);
  assert.deepEqual(thumbFrom3mf(model3mf({ 'Metadata/thumbnail.png': small }))?.bytes, small);
  assert.equal(thumbFrom3mf(model3mf()), null);
  const b64lines = (b: Uint8Array) => bytesToBase64(b).match(/.{1,78}/g)!.map((l) => `; ${l}`).join('\n');
  const gcode =
    `; generated by PrusaSlicer 2.8.1\n;\n; thumbnail begin 16x16 ${bytesToBase64(small).length}\n${b64lines(small)}\n; thumbnail end\n;\n` +
    `; thumbnail_QOI begin 64x64 100\n; cW9pZg==\n; thumbnail_QOI end\n` +
    `; thumbnail begin 32x32 ${bytesToBase64(big).length}\n${b64lines(big)}\n; thumbnail end\nG28\nG1 X10\n`;
  assert.deepEqual(thumbFromGcode(gcode)?.bytes, big, 'biggest PNG, QOI skipped');
  assert.equal(thumbFromGcode('G28\nG1 X1\n'), null);
  const bambu = `; HEADER_BLOCK_START\n; THUMBNAIL_BLOCK_START\n; thumbnail begin 32x32 ${bytesToBase64(big).length}\n${b64lines(big)}\n; thumbnail end\n; THUMBNAIL_BLOCK_END\n`;
  assert.deepEqual(thumbFromGcode(bambu)?.bytes, big, 'Bambu Studio G-code');
  ok('pictures in 3MF (plate_1 / thumbnail.png) and G-code comments');

  // bgcode: header, metadata block, a QOI and a PNG thumbnail, then G-code
  const parts: number[] = [];
  const u16 = (n: number) => parts.push(n & 255, n >> 8);
  const u32 = (n: number) => parts.push(n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24);
  const bytes = (b: Uint8Array | number[]) => parts.push(...b);
  bytes(strToU8('GCDE'));
  u32(1);
  u16(1); // CRC32 checksums
  const meta = strToU8('Producer=PrusaSlicer 2.8.1\n');
  u16(0); u16(0); u32(meta.length); u16(0); bytes(meta); u32(0);
  const qoi = new Uint8Array(40).fill(9);
  u16(5); u16(0); u32(qoi.length); u16(2); u16(64); u16(64); bytes(qoi); u32(0);
  u16(5); u16(0); u32(big.length); u16(0); u16(32); u16(32); bytes(big); u32(0);
  const gc = strToU8('G28\n');
  u16(1); u16(0); u32(gc.length); u16(0); bytes(gc); u32(0);
  assert.deepEqual(thumbFromBgcode(Uint8Array.from(parts))?.bytes, big);
  assert.equal(thumbFromBgcode(strToU8('G28\n')), null);
  ok('pictures in binary G-code (PNG block, QOI skipped)');

  // ---- a file opened with BamLan isn't a route
  assert.equal(redirectSystemPath({ path: 'content://com.android.providers.downloads.documents/document/msf%3A12', initial: true }), '/');
  assert.equal(redirectSystemPath({ path: 'content://media/external/file/12', initial: false }), null);
  assert.equal(redirectSystemPath({ path: 'file:///sdcard/Download/a.stl', initial: true }), '/');
  assert.equal(redirectSystemPath({ path: 'bamlan://printer/abc', initial: true }), 'bamlan://printer/abc');
  ok('links of files opened with BamLan start at home; bamlan:// links pass');

  // ---- base64
  for (let n = 0; n < 12; n++) {
    const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 255);
    assert.equal(bytesToBase64(b), Buffer.from(b).toString('base64'));
    assert.deepEqual(base64ToBytes(bytesToBase64(b)), b);
  }
  const r = Uint8Array.from({ length: 200_001 }, (_, i) => (i * 7919) & 255);
  assert.equal(bytesToBase64(r), Buffer.from(r).toString('base64'));
  ok('base64 both ways');

  // ---- the viewer page in Chromium
  if (!existsSync(PW)) {
    console.log('  - Playwright not found, viewer part skipped');
  } else {
    const { chromium } = await import(PW);
    const browser = await chromium.launch({ args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    try {
      const page = await browser.newPage({ viewport: { width: 360, height: 480 } });
      const errors: string[] = [];
      page.on('pageerror', (e: Error) => errors.push(e.message));
      await page.setContent(viewerPage());
      const msgs = () => page.evaluate('window.__msgs || []') as Promise<{ t: string; message?: string }[]>;
      const waitFor = async (t: string) => {
        for (let i = 0; i < 100; i++) {
          const m = (await msgs()).find((x) => x.t === t || x.t === 'error');
          if (m) return m;
          await page.waitForTimeout(50);
        }
        throw new Error(`no ${t}`);
      };
      const ready = await waitFor('ready');
      assert.equal(ready.t, 'ready', ready.message);
      const pm = quantize(cube);
      const b64 = bytesToBase64(new Uint8Array(pm.q.buffer));
      for (let i = 0; i < b64.length; i += 64) await page.evaluate(`window.__chunk(${JSON.stringify(b64.slice(i, i + 64))})`);
      await page.evaluate(`window.__show(${JSON.stringify({ min: pm.min, cell: pm.cell, size: pm.size, color: '#e8875a', line: '#55505f' })})`);
      const shown = await waitFor('shown');
      assert.equal(shown.t, 'shown', shown.message);
      await page.waitForTimeout(200);
      const orange = async () => {
        const shot = await page.screenshot({ type: 'png', omitBackground: true });
        return page.evaluate(async (b64png: string) => {
          const img = new Image();
          img.src = 'data:image/png;base64,' + b64png;
          await img.decode();
          const c = document.createElement('canvas');
          c.width = img.width;
          c.height = img.height;
          const g = c.getContext('2d')!;
          g.drawImage(img, 0, 0);
          const d = g.getImageData(0, 0, c.width, c.height).data;
          let n = 0;
          const tones = new Set<number>();
          for (let i = 0; i < d.length; i += 4) {
            if (d[i + 3] > 200 && d[i] > d[i + 2] + 40) {
              n++;
              tones.add(d[i] >> 3);
            }
          }
          return { n, tones: tones.size, center: Array.from(g.getImageData(c.width / 2, c.height / 2, 1, 1).data) };
        }, shot.toString('base64'));
      };
      const before = await orange();
      assert.ok(before.n > 5000, `model drawn: ${before.n} orange pixels`);
      assert.ok(before.tones >= 3, `faces shaded: ${before.tones} tones`);
      await page.mouse.move(180, 240);
      await page.mouse.down();
      await page.mouse.move(260, 200, { steps: 5 });
      await page.mouse.up();
      await page.waitForTimeout(150);
      const turned = await orange();
      assert.notEqual(JSON.stringify(turned), JSON.stringify(before), 'dragging turns the model');
      await page.mouse.wheel(0, 800);
      await page.waitForTimeout(150);
      const far = await orange();
      assert.ok(far.n < turned.n * 0.8, `wheel zooms out: ${turned.n} -> ${far.n}`);
      await page.dblclick('canvas');
      await page.waitForTimeout(150);
      assert.equal((await orange()).n, before.n, 'double-click resets the view');
      assert.deepEqual(errors, []);
      ok('viewer page: draws, turns, zooms and resets (WebGL2 in Chromium)');
    } finally {
      await browser.close();
    }
  }
  console.log(`\nall ${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
