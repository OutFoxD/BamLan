/**
 * The job's filament colour in every job state, also after the printer unloaded it; what
 * the printer does outside a print (loading filament); where its error is shown.
 * Run: npm run test:filament
 */
import assert from 'node:assert/strict';

import { applyJobFilament, filamentColor, JobMemory, loadJobMemories, pickJobTray } from '../src/lib/bambu/jobFilament';
import { hmsLevel } from '../src/lib/bambu/messages';
import { normalize, printErrorPlace } from '../src/lib/bambu/state';

/** An X1-style report: one AMS with red, blue, (empty), white; plus an external green spool. */
const report = (print: Record<string, unknown>, ams: Record<string, unknown> = {}) =>
  normalize({
    print: {
      gcode_state: 'RUNNING',
      subtask_name: 'Steckenteller v9',
      mc_percent: 40,
      ams: {
        ams: [
          {
            id: '0',
            tray: [
              { id: '0', tray_type: 'PLA', tray_color: 'D02020FF' },
              { id: '1', tray_type: 'PLA', tray_color: '2050D0FF' },
              { id: '2' },
              { id: '3', tray_type: 'PETG', tray_color: 'F0F0F0FF' },
            ],
          },
        ],
        tray_now: '1',
        tray_tar: '1',
        tray_pre: '1',
        ...ams,
      },
      vt_tray: { id: '254', tray_type: 'PLA', tray_color: '20A040FF' },
      ...print,
    },
  });

const RED = '#D02020';
const BLUE = '#2050D0';
const WHITE = '#F0F0F0';
const GREEN = '#20A040';

/** Feeds reports through one printer's memory, like a connection does. */
function run(id: string, ...reports: ReturnType<typeof report>[]) {
  return reports.map((r) => filamentColor(applyJobFilament(id, r)));
}

const saved: Record<string, JobMemory> = {};
loadJobMemories({}, (all) => Object.assign(saved, all));

const tests: [string, () => void][] = [
  [
    'printing: the loaded tray',
    () => {
      assert.deepEqual(run('p1', report({})), [BLUE]);
    },
  ],
  [
    'finished after the X1 unloaded: still the job’s colour',
    () => {
      const unloaded = { tray_now: '255', tray_tar: '255', tray_pre: '255' };
      const colors = run(
        'p2',
        report({}),
        report({ gcode_state: 'FINISH', mc_percent: 100 }, unloaded),
      );
      assert.deepEqual(colors, [BLUE, BLUE]);
    },
  ],
  [
    'stopped (failed) and paused after a run-out keep it too',
    () => {
      const failed = run('p3', report({}), report({ gcode_state: 'FAILED', print_error: 0x0300400c }, { tray_now: '255', tray_pre: '255' }));
      assert.deepEqual(failed, [BLUE, BLUE]);
      // Run-out: the tray is empty now, so the remembered colour is used.
      const runout = run(
        'p4',
        report({}),
        report({ gcode_state: 'PAUSE' }, { tray_now: '255', ams: [{ id: '0', tray: [{ id: '1', tray_type: '' }] }] }),
      );
      assert.deepEqual(runout, [BLUE, BLUE]);
    },
  ],
  [
    'opened after the print ended (nothing remembered): the printer’s previous tray',
    () => {
      assert.deepEqual(run('p5', report({ gcode_state: 'FINISH' }, { tray_now: '255', tray_pre: '3' })), [WHITE]);
    },
  ],
  [
    'preparing before the filament is loaded: the tray it is about to load',
    () => {
      assert.deepEqual(run('p6', report({ gcode_state: 'PREPARE' }, { tray_now: '255', tray_tar: '0', tray_pre: '3' })), [RED]);
    },
  ],
  [
    'multi-colour: the colour of the last tray the job used',
    () => {
      const colors = run('p7', report({}), report({}, { tray_now: '0' }), report({ gcode_state: 'FINISH' }, { tray_now: '255', tray_pre: '255' }));
      assert.deepEqual(colors, [BLUE, RED, RED]);
    },
  ],
  [
    'a new job does not take the last job’s colour',
    () => {
      run('p8', report({}));
      const next = report({ gcode_state: 'PREPARE', subtask_name: 'Other part' }, { tray_now: '255', tray_tar: '255', tray_pre: '255' });
      assert.equal(filamentColor(applyJobFilament('p8', next)), null);
    },
  ],
  [
    'external spool, and editing the job’s tray colour after it finished shows the new colour',
    () => {
      assert.deepEqual(run('p9', report({}, { tray_now: '254' })), [GREEN]);
      run('p10', report({}));
      const after = report({ gcode_state: 'FINISH' }, { tray_now: '255', tray_pre: '255', ams: [{ id: '0', tray: [{ id: '1', tray_type: 'PLA', tray_color: 'FFAA00FF' }] }] });
      assert.equal(filamentColor(applyJobFilament('p10', after)), '#FFAA00');
    },
  ],
  [
    'idle with nothing loaded and nothing to go on: unknown; memory is saved per printer',
    () => {
      assert.equal(filamentColor(applyJobFilament('p11', report({ gcode_state: 'IDLE', subtask_name: '' }, { tray_now: '255', tray_pre: '255', tray_tar: '255' }))), null);
      assert.equal(saved.p2?.job, 'Steckenteller v9');
      assert.equal(saved.p2?.slot, 1);
      const r = pickJobTray(saved.p2, report({ gcode_state: 'FINISH' }, { tray_now: '255', tray_pre: '255' }));
      assert.equal(r.color, BLUE);
    },
  ],
  [
    'loading filament after a finished print shows as an activity, with the step and the spool',
    () => {
      const p = report({ gcode_state: 'FINISH', ams_status: 0x0102, nozzle_target_temper: 250 }, { tray_now: '255', tray_tar: '1' });
      assert.equal(p.state, 'finished');
      assert.equal(p.activity?.title, 'Loading filament');
      assert.equal(p.activity?.step, 'Heating the nozzle');
      assert.deepEqual(p.activity?.target, { amsId: 0, slot: 1 });
      const out = report({ gcode_state: 'IDLE', ams_status: 0x0103 }, { tray_now: '3', tray_tar: '255' });
      assert.equal(out.activity?.title, 'Unloading filament');
      assert.equal(out.activity?.step, 'Cutting the filament');
    },
  ],
  [
    'no activity during a print, when the AMS is idle, or for a stage left standing with a cold nozzle',
    () => {
      assert.equal(report({ ams_status: 0x0102 }).activity, null);
      assert.equal(report({ gcode_state: 'FINISH', ams_status: 0x0300 }).activity, null);
      assert.equal(report({ gcode_state: 'FINISH', stg_cur: 22, nozzle_target_temper: 0 }).activity, null);
      // A printer without an AMS: only the stage says it, while the nozzle is heated.
      const noAms = report({ gcode_state: 'FINISH', stg_cur: 24, nozzle_target_temper: 220 }, { tray_now: '255', tray_tar: '255' });
      assert.equal(noAms.activity?.title, 'Loading filament');
      assert.equal(report({ gcode_state: 'IDLE', ams_status: 0x0200 }).activity?.kind, 'rfid');
    },
  ],
  [
    'a load error after a finished print: shown once, not with the old print',
    () => {
      const hms = [{ attr: 0x07007000, code: 0x00020005 }];
      const both = report({ gcode_state: 'FINISH', print_error: 0x07008005, hms }, { tray_now: '255' });
      assert.equal(both.hms[0].code, '0700_7000_0002_0005');
      assert.equal(printErrorPlace(both, hmsLevel), null, 'the HMS message already says it');
      const alone = report({ gcode_state: 'FINISH', print_error: 0x07008005 }, { tray_now: '255' });
      assert.equal(printErrorPlace(alone, hmsLevel), 'alerts');
      const stopped = report({ gcode_state: 'FAILED', print_error: 0x0300400c });
      assert.equal(printErrorPlace(stopped, hmsLevel), 'job');
      const pausedJob = report({ gcode_state: 'PAUSE', print_error: 0x07008005 });
      assert.equal(printErrorPlace(pausedJob, hmsLevel), 'job');
      // Loading after a stopped print: the old "cancelled" isn't shown; a new load error is.
      const loadAfterStop = report({ gcode_state: 'FAILED', print_error: 0x0300400c, ams_status: 0x0105 }, { tray_now: '255', tray_tar: '0' });
      assert.equal(printErrorPlace(loadAfterStop, hmsLevel), null);
      const failedLoad = report({ gcode_state: 'FAILED', print_error: 0x07008005, ams_status: 0x0105 }, { tray_now: '255', tray_tar: '0' });
      assert.equal(printErrorPlace(failedLoad, hmsLevel), 'alerts');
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
