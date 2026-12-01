/**
 * Slicing for the A1 mini: settings, the G-code check, and the .gcode.3mf package.
 * The fixture is the start and end of a real Kiri:Moto 4.7 slice of a 20 mm cube with
 * these settings (sliced in Chromium against a local grid-apps build).
 * Run: npm run test:slicer
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { kiriStats, packGcode3mf, PRINTER_MODEL_ID, unpack } from '../src/lib/slicer/gcode3mf';
import { A1MINI_START, a1MiniDevice, checkGcode, DEFAULT_SLICE, processFor } from '../src/lib/slicer/kiri';
import { md5Hex } from '../src/lib/slicer/md5';
import { slicedInfo, stlFor, stlFrom3mf } from '../src/lib/slicer/mesh';
import { durationSeconds, gcodeInfo, modelFromText } from '../src/lib/slicer/gcodeInfo';
import { strToU8, zipSync } from 'fflate';

const fixture = readFileSync(path.join(import.meta.dirname, 'fixtures/kiri-a1mini-cube.gcode'), 'utf8');

const tests: [string, () => void][] = [
  [
    'md5 matches node',
    () => {
      for (const s of ['', 'a', 'The quick brown fox jumps over the lazy dog', 'x'.repeat(1000), fixture]) {
        const b = new TextEncoder().encode(s);
        assert.equal(md5Hex(b), createHash('md5').update(b).digest('hex').toUpperCase());
      }
    },
  ],
  [
    'A1 mini device: 180 mm bed, our own start, no tool changes',
    () => {
      const d = a1MiniDevice();
      assert.deepEqual([d.bedWidth, d.bedDepth, d.maxHeight], [180, 180, 180]);
      assert.deepEqual(d.gcodeChange, []);
      assert.ok(d.gcodePre.includes('G28'));
      assert.ok(!A1MINI_START.some((l) => /M620|M621|M1002|T\d/.test(l)), 'nothing Bambu-specific for the AMS');
    },
  ],
  [
    'process settings per material and quality',
    () => {
      const pla = processFor(DEFAULT_SLICE);
      assert.equal(pla.outputTemp, 220);
      assert.equal(pla.outputBedTemp, 65);
      assert.equal(pla.sliceHeight, 0.2);
      assert.equal(pla.sliceSupportType, 'disabled');
      const petg = processFor({ ...DEFAULT_SLICE, material: 'PETG', quality: 'fine', supports: true, infill: 0 });
      assert.equal(petg.outputTemp, 245);
      assert.equal(petg.sliceHeight, 0.12);
      assert.equal(petg.sliceSupportType, 'automatic');
      assert.equal(petg.sliceFillType, 'none');
    },
  ],
  [
    'the real Kiri:Moto output passes the check; its stats are read',
    () => {
      assert.deepEqual(checkGcode(fixture), []);
      assert.match(fixture, /M109 S220/);
      assert.match(fixture, /; total layer number: 100/);
      const s = kiriStats(fixture);
      assert.equal(s.seconds, 1365);
      assert.ok(s.filamentM && Math.abs(s.filamentM - 1.279) < 0.01);
    },
  ],
  [
    'the check refuses moves off the bed, too tall, tool changes, and empty files',
    () => {
      assert.match(checkGcode('G1 X200 Y10 E1').join(), /outside/);
      assert.match(checkGcode('G1 X10 Y10\nG1 Z190').join(), /taller/);
      assert.match(checkGcode('G1 X10 Y10\nT1').join(), /tools/);
      assert.match(checkGcode('M104 S220').join(), /no moves/);
      assert.match(checkGcode('G1 X10 Y10\nM104 S320').join(), /300/);
      // Relative moves add up.
      assert.match(checkGcode('G1 X170 Y10\nG91\nG1 X20\nG90').join(), /outside/);
    },
  ],
  [
    '.gcode.3mf: G-code, its MD5, slice info with the printer model',
    () => {
      const bytes = packGcode3mf(fixture, { title: 'Cube', printerModelId: PRINTER_MODEL_ID.A1MINI, seconds: 1365, filamentM: 1.28 });
      const files = unpack(bytes);
      const names = Object.keys(files).sort();
      assert.deepEqual(names, [
        '3D/3dmodel.model',
        'Metadata/plate_1.gcode',
        'Metadata/plate_1.gcode.md5',
        'Metadata/slice_info.config',
        '[Content_Types].xml',
        '_rels/.rels',
      ]);
      const gcode = files['Metadata/plate_1.gcode'];
      assert.equal(new TextDecoder().decode(gcode), fixture);
      assert.equal(new TextDecoder().decode(files['Metadata/plate_1.gcode.md5']), createHash('md5').update(gcode).digest('hex').toUpperCase());
      const info = new TextDecoder().decode(files['Metadata/slice_info.config']);
      assert.match(info, /printer_model_id" value="N1"/);
      assert.match(info, /prediction" value="1365"/);
    },
  ],
  [
    '3MF to STL: meshes in part files, components and build transforms',
    () => {
      const cube = `<object id="2" type="model"><mesh><vertices>${[[0,0,0],[10,0,0],[10,10,0],[0,10,0],[0,0,10],[10,0,10],[10,10,10],[0,10,10]].map(([x,y,z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join('')}</vertices><triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="4" v2="5" v3="6"/></triangles></mesh></object>`;
      const part = `<?xml version="1.0"?><model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>${cube}</resources></model>`;
      const root = `<?xml version="1.0"?><model xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"><resources><object id="1" type="model"><components><component p:path="/3D/Objects/part.model" objectid="2" transform="1 0 0 0 1 0 0 0 1 10 0 0"/></components></object></resources><build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 0 5 0"/></build></model>`;
      const zip = zipSync({ '3D/3dmodel.model': strToU8(root), '3D/Objects/part.model': strToU8(part) });
      const stl = stlFrom3mf(zip);
      const v = new DataView(stl.buffer);
      assert.equal(v.getUint32(80, true), 2);
      const xs: number[] = [];
      const ys: number[] = [];
      for (let t = 0; t < 2; t++) for (let k = 0; k < 3; k++) {
        xs.push(v.getFloat32(84 + t * 50 + 12 + k * 12, true));
        ys.push(v.getFloat32(84 + t * 50 + 16 + k * 12, true));
      }
      assert.deepEqual([Math.min(...xs), Math.max(...xs)], [10, 20]);
      assert.deepEqual([Math.min(...ys), Math.max(...ys)], [5, 15]);
      assert.throws(() => stlFor('part.step', new Uint8Array(4)), /STL and 3MF/);
    },
  ],
  [
    'a 3MF that is already sliced is recognised, with its printer',
    () => {
      const bytes = packGcode3mf(fixture, { title: 'Cube', printerModelId: PRINTER_MODEL_ID.A1MINI });
      assert.deepEqual(slicedInfo(bytes), { plates: 1, printerModelId: 'N1' });
      assert.equal(slicedInfo(zipSync({ '3D/3dmodel.model': strToU8('<model/>') })), null);
    },
  ],
  [
    'ready-made G-code: which printer, slicer, time, filament, AMS',
    () => {
      const prusa = [
        '; generated by PrusaSlicer 2.9.7+linux-x64 on 2026-12-01 at 19:27:00 UTC',
        'M620 S0A',
        'T0',
        'M621 S0A',
        'G1 X10 Y10 E1',
        '; filament used [mm] = 6510.33',
        '; estimated printing time (normal mode) = 37m 51s',
        '; printer_model = A1MINI',
        '; printer_settings_id = Bambu Lab A1 mini 0.4 nozzle',
      ].join('\n');
      const i = gcodeInfo(prusa);
      assert.equal(i.model, 'A1MINI');
      assert.equal(i.slicer, 'PrusaSlicer 2.9.7+linux-x64');
      assert.equal(i.seconds, 37 * 60 + 51);
      assert.ok(i.filamentM && Math.abs(i.filamentM - 6.51) < 0.01);
      assert.equal(i.usesAms, true);
      // Bambu Studio's header style.
      const bambu = gcodeInfo('; HEADER_BLOCK_START\n; BambuStudio 02.04.00.70\n; model printing time: 1h 2m 3s; total estimated time: 1h 5m 0s\n; total filament length [mm] : 1200\n; HEADER_BLOCK_END\n; printer_model = Bambu Lab X1 Carbon\nG1 X1 Y1');
      assert.equal(bambu.model, 'X1C');
      assert.equal(bambu.seconds, 3900);
      // A Prusa printer's G-code isn't for a Bambu.
      const mini = gcodeInfo('; generated by PrusaSlicer 2.9.7\nG1 X1 Y1\n; printer_model = MINIIS\n; printer_settings_id = Original Prusa MINI & MINI+');
      assert.equal(mini.model, null);
      assert.equal(mini.foreign, true);
      assert.equal(modelFromText('Bambu Lab A1 0.4 nozzle'), 'A1');
      assert.equal(modelFromText('Bambu Lab P1S'), 'P1S');
      assert.equal(durationSeconds('2d 1h'), 2 * 86400 + 3600);
    },
  ],
  [
    'external G-code may change AMS slots and use the wipe area just off the bed',
    () => {
      const g = 'G1 X-13.5 Y10\nM620 S1A\nT1\nM621 S1A\nG1 X90 Y90 E1';
      assert.deepEqual(checkGcode(g, { x: 180, y: 180, z: 180 }, true), []);
      assert.match(checkGcode(g).join(), /outside|tools/);
      assert.match(checkGcode('G1 X250 Y10', { x: 180, y: 180, z: 180 }, true).join(), /another printer/);
    },
  ],
];

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n    ${(e as Error).message}`);
  }
}
console.log(failed ? `\n${failed} failed` : `\nall ${tests.length} passed`);
process.exit(failed ? 1 : 0);
