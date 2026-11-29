/**
 * Print events for notifications, from printer reports in a row.
 * Run: npm run test:events
 */
import assert from 'node:assert/strict';

import { hmsLevel, hmsText, printErrorText } from '../src/lib/bambu/messages';
import { describeEvent, detectEvents, newMemory, PrintEvent, progressLine } from '../src/lib/bambu/printEvents';
import { normalize, PrinterStatus } from '../src/lib/bambu/state';

const report = (print: Record<string, unknown>): PrinterStatus =>
  normalize({
    print: {
      gcode_state: 'RUNNING',
      subtask_name: 'Cable clip',
      layer_num: 10,
      total_layer_num: 100,
      mc_percent: 10,
      mc_remaining_time: 75,
      stg_cur: 0,
      hms: [],
      ...print,
    },
  });

/** Feeds reports in order and collects the events. */
function run(...reports: PrinterStatus[]): PrintEvent[] {
  const mem = newMemory();
  let prev: PrinterStatus | null = null;
  const out: PrintEvent[] = [];
  for (const r of reports) {
    out.push(...detectEvents(prev, r, mem));
    prev = r;
  }
  return out;
}

const kinds = (e: PrintEvent[]) => e.map((x) => x.kind);
const HMS = { attr: 0x03000100, code: 0x00010007 }; // 0300_0100_0001_0007

const tests: [string, () => void][] = [
  [
    'finished: once, after a running print, not on the first report',
    () => {
      assert.deepEqual(kinds(run(report({ gcode_state: 'FINISH' }))), []);
      const e = run(report({}), report({ gcode_state: 'FINISH', mc_percent: 100 }), report({ gcode_state: 'FINISH' }));
      assert.deepEqual(kinds(e), ['finished']);
      assert.equal(describeEvent(e[0], 'Fcker').title, 'Fcker: print finished');
    },
  ],
  [
    'failed vs stopped by someone',
    () => {
      const failed = run(report({}), report({ gcode_state: 'FAILED', print_error: 0x0500_4002 }));
      assert.deepEqual(failed, [{ kind: 'failed', job: 'Cable clip', cancelled: false, code: '0500_4002' }]);
      assert.equal(describeEvent(failed[0], 'X').error, true);
      const stopped = run(report({}), report({ gcode_state: 'FAILED', print_error: 0x0300_400c }));
      assert.equal((stopped[0] as { cancelled: boolean }).cancelled, true);
      assert.equal(describeEvent(stopped[0], 'X').title, 'X: print stopped');
    },
  ],
  [
    'paused with a reason; a pause by the user is quiet',
    () => {
      const runout = run(report({}), report({ gcode_state: 'PAUSE', stg_cur: 6, hms: [HMS] }));
      assert.deepEqual(kinds(runout), ['paused'], 'the HMS message that comes with a pause is covered by it');
      assert.match(describeEvent(runout[0], 'A1 mini').text, /^Filament runout\.\nCable clip/);
      assert.deepEqual(kinds(run(report({}), report({ gcode_state: 'PAUSE', stg_cur: 16 }))), []);
    },
  ],
  [
    'new printer messages during a print, each only once',
    () => {
      const e = run(report({}), report({ hms: [HMS] }), report({ hms: [HMS] }));
      assert.deepEqual(e, [{ kind: 'attention', job: 'Cable clip', codes: ['0300_0100_0001_0007'], printError: null }]);
      assert.match(describeEvent(e[0], 'X1C').text, /^The heatbed temperature is abnormal/);
      // Already showing when we connected: not news.
      assert.deepEqual(kinds(run(report({ hms: [HMS] }), report({ hms: [HMS] }))), []);
    },
  ],
  [
    'first layer done, once, only when we saw it happen',
    () => {
      const e = run(
        report({ gcode_state: 'PREPARE', layer_num: 0 }),
        report({ layer_num: 1 }),
        report({ layer_num: 2 }),
        report({ layer_num: 3 }),
      );
      assert.deepEqual(kinds(e), ['firstLayer']);
      assert.deepEqual(kinds(run(report({ layer_num: 40 }), report({ layer_num: 41 }))), []);
    },
  ],
  [
    'a new job resets what was said',
    () => {
      const e = run(
        report({ hms: [HMS] }),
        report({ gcode_state: 'FINISH' }),
        report({ gcode_state: 'IDLE', subtask_name: '' }),
        report({ gcode_state: 'RUNNING', subtask_name: 'Hook', layer_num: 1 }),
        report({ subtask_name: 'Hook', layer_num: 2 }),
        report({ subtask_name: 'Hook', layer_num: 2, gcode_state: 'FINISH' }),
      );
      assert.deepEqual(kinds(e), ['finished', 'firstLayer', 'finished']);
      assert.equal(e[2].job, 'Hook');
    },
  ],
  [
    'A1 mini filament runout: the reason comes from the print error, not the step',
    () => {
      const e = run(
        report({ stg_cur: 1, layer_num: 0 }),
        report({ gcode_state: 'PAUSE', stg_cur: 1, layer_num: 0, print_error: 0x03008015 }),
      );
      assert.deepEqual(kinds(e), ['paused']);
      const d = describeEvent(e[0], 'A1 mini', 'A1MINI');
      assert.match(d.text, /^The filament on external spool has run out/);
      assert.doesNotMatch(d.text, /bed leveling/i);
    },
  ],
  [
    'readable texts for codes, per model where Bambu has one',
    () => {
      assert.match(printErrorText('0300_8015') ?? '', /run out/);
      assert.equal(printErrorText('0000_0000'), null);
      assert.match(hmsText('0300_0200_0001_0001', 'H2D') ?? '', /^The right nozzle/);
      assert.match(hmsText('0300_0200_0001_0001', 'X1C') ?? '', /^The nozzle temperature/);
      assert.equal(hmsLevel('0300_0100_0004_0001'), 4);
    },
  ],
  [
    'progress line for the ongoing notification',
    () => {
      assert.equal(progressLine(report({ mc_percent: 45, mc_remaining_time: 80 })), '45%, 1 h 20 min left');
      assert.equal(progressLine(report({ gcode_state: 'PAUSE', mc_percent: 45 })), 'Paused at 45%');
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
