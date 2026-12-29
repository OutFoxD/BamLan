/**
 * Per-model capabilities and the preheat, filament and warm-up commands.
 *
 * Run: npm run test:features
 */
import assert from 'node:assert/strict';

import {
  chamberWarmupGcode,
  cooldownGcode,
  loadFilament,
  presetFor,
  presetsFor,
  spoolNozzleTemp,
  unloadFilament,
  setTrayFilament,
} from '../src/lib/bambu/commands';
import { modelInfo, modelFromSerial } from '../src/lib/bambu/models';
import { hexToHsv, hsvToHex, normalizeHex } from '../src/lib/color';
import { amsName, normalize, trayAt, trayPlace } from '../src/lib/bambu/state';

const tests: [string, () => Promise<void> | void][] = [];
const test = (n: string, f: () => Promise<void> | void) => tests.push([n, f]);

test('colour helpers: hex, HSV both ways, filament command keeps the preset', () => {
  assert.equal(normalizeHex('a7b89a'), '#A7B89A');
  assert.equal(normalizeHex('#fff'), '#FFFFFF');
  assert.equal(normalizeHex('zzz'), null);
  for (const hex of ['#FF0000', '#00AE42', '#A7B89A', '#101010', '#FFFFFF']) {
    const { h, s, v } = hexToHsv(hex);
    assert.equal(hsvToHex(h, s, v), hex);
  }
  const ams = setTrayFilament({ amsId: 0, slot: 3, infoIdx: 'GFL99', type: 'PLA', color: '#a7b89a', nozzleMin: 190, nozzleMax: 240 });
  assert.deepEqual({ ...(ams.print as object), sequence_id: undefined }, {
    sequence_id: undefined,
    command: 'ams_filament_setting',
    ams_id: 0,
    tray_id: 3,
    tray_info_idx: 'GFL99',
    tray_color: 'A7B89AFF',
    nozzle_temp_min: 190,
    nozzle_temp_max: 240,
    tray_type: 'PLA',
  });
  const ext = setTrayFilament({ amsId: 255, slot: 0, infoIdx: '', type: 'PETG', color: '#000000', nozzleMin: 0, nozzleMax: 0 }).print as Record<string, unknown>;
  assert.equal(ext.tray_id, 254);
  assert.equal(ext.slot_id, 0);
});

test('model from the serial prefix when get_version has no product name', () => {
  assert.equal(modelFromSerial('0300ABC00000000'), 'A1MINI'); // dummy serials
  assert.equal(modelFromSerial('00M00A000000000'), 'X1C');
  assert.equal(modelFromSerial('01P00A000000000'), 'P1S');
  assert.equal(modelFromSerial('XYZ'), undefined);
  assert.equal(modelFromSerial(undefined), undefined);
});

test('A1 mini: part fan only, no chamber sensor, 80° bed, bed slinger', () => {
  const m = modelInfo('A1MINI');
  assert.deepEqual(m.fans, ['part']);
  assert.equal(m.chamberTemp, false);
  assert.equal(m.chamberHeaterMax, 0);
  assert.equal(m.bedMax, 80);
  assert.equal(m.enclosed, false);
  assert.equal(m.bedSlinger, true);
  assert.equal(m.camera, 'jpeg');
});

test('X1C: all fans, chamber sensor without heater; X1E and H2D have a chamber heater', () => {
  const x1c = modelInfo('X1C');
  assert.deepEqual(x1c.fans, ['part', 'aux', 'chamber']);
  assert.equal(x1c.chamberTemp, true);
  assert.equal(x1c.chamberHeaterMax, 0);
  assert.equal(x1c.bedMax, 110);
  assert.ok(modelInfo('X1E').chamberHeaterMax > 0);
  assert.ok(modelInfo('H2D').chamberHeaterMax > 0);
  assert.equal(modelInfo('P1S').chamberTemp, false);
  // Unknown printers show everything rather than hiding something they have.
  assert.deepEqual(modelInfo(undefined).fans, ['part', 'aux', 'chamber']);
});

test('presets: open printers get no ABS/ASA/PC, and temperatures stay within limits', () => {
  const open = presetsFor(modelInfo('A1MINI')).map((p) => p.name);
  assert.deepEqual(open, ['PLA', 'PETG', 'TPU']);
  const closed = presetsFor(modelInfo('X1C'));
  assert.ok(closed.some((p) => p.name === 'PC-ABS'));
  assert.ok(closed.every((p) => p.bed <= 110 && p.nozzle <= 300));
  const p1s = presetsFor(modelInfo('P1S'));
  assert.equal(p1s.find((p) => p.name === 'PC')!.bed, 100);
});

test('spool temperature: own range first, then the material, rounded to 5°', () => {
  assert.equal(spoolNozzleTemp({ type: 'PETG', nozzleMin: 240, nozzleMax: 270 }), 255);
  assert.equal(spoolNozzleTemp({ type: 'PLA', nozzleMin: 190, nozzleMax: 231 }), 210);
  assert.equal(spoolNozzleTemp({ type: 'PETG-CF', nozzleMin: 0, nozzleMax: 0 }), 250);
  assert.equal(spoolNozzleTemp({ type: 'PA6-CF', nozzleMin: 0, nozzleMax: 0 }), 280);
  assert.equal(spoolNozzleTemp({ type: 'PA6-CF', nozzleMin: 0, nozzleMax: 0 }, 260), 260);
  assert.equal(spoolNozzleTemp({ type: '', nozzleMin: 0, nozzleMax: 0 }), 220);
  assert.equal(presetFor('PC-ABS')?.name, 'PC-ABS');
  assert.equal(presetFor('PCTG')?.name, 'PETG');
  assert.equal(presetFor('PAHT-CF')?.name, 'PA');
  assert.equal(presetFor('PVA'), undefined);
});

test('load: AMS slot and external spool targets; unload targets 255', () => {
  const a = loadFilament(1, 2, 250, 31.6) as any;
  assert.equal(a.print.command, 'ams_change_filament');
  assert.deepEqual(
    { ams: a.print.ams_id, slot: a.print.slot_id, target: a.print.target, cur: a.print.curr_temp, tar: a.print.tar_temp },
    { ams: 1, slot: 2, target: 6, cur: 32, tar: 250 },
  );
  const e = loadFilament(255, 0, 220) as any;
  assert.deepEqual([e.print.ams_id, e.print.slot_id, e.print.target], [255, 0, 254]);
  const u = unloadFilament(0, 220, 25) as any;
  assert.deepEqual([u.print.ams_id, u.print.slot_id, u.print.target, u.print.tar_temp], [0, 255, 255, 220]);
});

test('chamber warm-up: heat and fans first, then home, then raise the bed', () => {
  const g = chamberWarmupGcode(modelInfo('X1C')).split('\n');
  assert.deepEqual(g, ['M140 S110', 'M106 P2 S255', 'M106 P3 S0', 'G28', 'G90', 'G1 Z10 F600']);
  assert.ok(g.indexOf('G28') < g.indexOf('G1 Z10 F600'));
  // P1S tops out at 100°.
  assert.equal(chamberWarmupGcode(modelInfo('P1S')).split('\n')[0], 'M140 S100');
  const off = cooldownGcode(modelInfo('X1C')).split('\n');
  assert.deepEqual(off, ['M104 S0', 'M140 S0', 'M106 P2 S0']);
  assert.ok(cooldownGcode(modelInfo('H2D')).includes('M141 S0'));
});

test('A1 mini report: no AMS lite sensors, external spool kept, spool temp range read', () => {
  const s = normalize({
    print: {
      gcode_state: 'IDLE',
      chamber_temper: 5,
      ams: {
        tray_now: '254',
        ams: [{ id: '0', temp: '0.0', humidity_raw: '0', tray: [{ id: '0', tray_type: 'PLA', tray_color: 'FFFFFFFF' }] }],
      },
      vt_tray: { id: '254', tray_type: 'PETG-CF', tray_color: '2B2B2DFF', nozzle_temp_min: '240', nozzle_temp_max: '270', remain: 0 },
    },
  });
  assert.equal(s.ams[0].temp, null);
  assert.equal(s.ams[0].humidity, null);
  assert.equal(s.external?.type, 'PETG-CF');
  assert.equal(s.external?.active, true);
  assert.equal(s.external?.remain, null);
  assert.equal(spoolNozzleTemp(s.external!), 255);
});

test('AMS HT (unit 128, one slot): name, active tray, target and load command', () => {
  const tray = (id: number, type: string, color: string) => ({ id: String(id), tray_type: type, tray_color: color, remain: 80 });
  const s = normalize({
    print: {
      ams: {
        ams: [
          { id: '0', tray: [tray(0, 'PLA', 'FF0000FF'), tray(1, 'PLA', '00FF00FF'), tray(2, '', '00000000'), tray(3, 'PETG', '0000FFFF')] },
          { id: '128', temp: '45.0', humidity_raw: '12', tray: [tray(0, 'PA-CF', '222222FF')] },
        ],
        tray_now: '128',
        tray_tar: '128',
        tray_pre: '3',
      },
    },
  });
  assert.deepEqual(s.ams.map((u) => amsName(u.id, s.ams)), ['AMS', 'AMS HT']);
  const ht = s.ams[1].trays[0];
  assert.equal(ht.active, true, 'tray_now 128 is the AMS HT slot');
  assert.equal(s.ams[0].trays.some((t) => t.active), false);
  assert.equal(trayPlace(ht, s.ams), 'AMS HT');
  assert.equal(trayPlace(s.ams[0].trays[3], s.ams), 'AMS, slot 4');
  assert.equal(trayPlace(s.ams[0].trays[3]), 'AMS 1, slot 4');
  assert.deepEqual(s.trayTarget, { amsId: 128, slot: 0 });
  assert.equal(trayAt(s, s.trayTarget)?.type, 'PA-CF');
  assert.deepEqual(s.trayPrevious, { amsId: 0, slot: 3 });
  const load = loadFilament(128, 0, 280).print as Record<string, unknown>;
  assert.equal(load.ams_id, 128);
  assert.equal(load.slot_id, 0);
  assert.equal(load.target, 128);
  assert.equal((loadFilament(1, 2, 220).print as Record<string, unknown>).target, 6, 'four-slot units unchanged');
  assert.equal(amsName(129, [{ id: 128 }, { id: 129 }]), 'AMS HT 2');
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log('  ✓', name);
  } catch (e) {
    failed++;
    console.log('  ✗', name, '\n    ', (e as Error).stack?.split('\n').slice(0, 4).join('\n     '));
  }
}
console.log(failed ? `\n${failed} failed` : `\nall ${tests.length} passed`);
process.exit(failed ? 1 : 0);
