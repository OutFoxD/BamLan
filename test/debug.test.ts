/**
 * The debug log must never hold an access code or a full serial number,
 * wherever they show up. Run: npm run test:debug
 */
import assert from 'node:assert/strict';

import { addSecret, clearLog, dbg, dbgError, dumpLog, getLines } from '../src/lib/debug';

const tests: [string, () => void][] = [
  [
    'masks access codes and keeps only the end of a serial',
    () => {
      clearLog();
      addSecret('abcd1234');
      addSecret('01P00A123456789', 4);
      dbg('mqtt', 'login with abcd1234 on device/01P00A123456789/report');
      const text = dumpLog();
      assert.ok(!text.includes('abcd1234'));
      assert.ok(!text.includes('01P00A123456789'));
      assert.ok(text.includes('…6789'));
    },
  ],
  [
    'masks FTP PASS lines even for codes it was never told about',
    () => {
      clearLog();
      dbg('ftps', '> PASS neverseenbefore');
      assert.equal(getLines()[0].text, '> PASS ***');
    },
  ],
  [
    'masks secrets inside error messages',
    () => {
      clearLog();
      addSecret('zzzz9999');
      dbgError('tls', 'connect', new Error('bad zzzz9999'));
      assert.ok(!getLines()[0].text.includes('zzzz9999'));
    },
  ],
  [
    'keeps only the newest 3000 lines',
    () => {
      clearLog();
      for (let i = 0; i < 3050; i++) dbg('app', `line ${i}`);
      assert.equal(getLines().length, 3000);
      assert.equal(getLines()[0].text, 'line 50');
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
