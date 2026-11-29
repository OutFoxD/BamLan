/**
 * Firmware versions, the wiki and download-page parsers, and when an SD card
 * update is allowed.
 *
 * Run: npm run test:firmware
 */
import assert from 'node:assert/strict';

import {
  compareVersions,
  fileNameFromUrl,
  firmwareKeyFor,
  isoDate,
  newestRelease,
  normalizeVersion,
  notesToText,
  parseCatalogEntry,
  parseReleaseHistory,
  sdUpdateBlocker,
  updateMedium,
} from '../src/lib/bambu/firmware';

const tests: [string, () => Promise<void> | void][] = [];
const test = (n: string, f: () => Promise<void> | void) => tests.push([n, f]);

test('versions compare by number, padded to four parts', () => {
  assert.ok(compareVersions('01.09.01.00', '01.08.02.00') > 0);
  assert.ok(compareVersions('01.08.02.00', '01.08.02.01') < 0);
  assert.equal(compareVersions('01.07.00.00', '1.7'), 0);
  assert.ok(compareVersions('01.10.00.00', '01.09.99.99') > 0);
  // Unknown versions sort oldest, so anything real counts as newer.
  assert.ok(compareVersions('01.00.00.00', null) > 0);
  assert.equal(compareVersions(null, undefined), 0);
  assert.equal(normalizeVersion('1.9.1'), '01.09.01.00');
  assert.equal(normalizeVersion('v01.02.03.04'), '01.02.03.04');
  assert.equal(normalizeVersion('latest'), null);
});

test('model keys: X1 and X1C share one, P1P and P1S share one, H2D Pro has its own', () => {
  assert.equal(firmwareKeyFor('X1C'), 'x1');
  assert.equal(firmwareKeyFor('X1'), 'x1');
  assert.equal(firmwareKeyFor('P1P'), 'p1');
  assert.equal(firmwareKeyFor('P1S'), 'p1');
  assert.equal(firmwareKeyFor('A1MINI'), 'a1-mini');
  assert.equal(firmwareKeyFor('H2D', 'Bambu Lab H2D'), 'h2d');
  assert.equal(firmwareKeyFor('H2D', 'Bambu Lab H2D Pro'), 'h2d-pro');
  assert.equal(firmwareKeyFor('OTHER'), null);
  assert.equal(firmwareKeyFor(undefined), null);
  assert.equal(updateMedium('x1'), 'sd');
  assert.equal(updateMedium('h2s'), 'usb');
  assert.equal(updateMedium('p2s'), 'unknown');
});

test('wiki release history: heading anchors with and without the dash, newest first', () => {
  const html = `
    <h2 id="h-01080200-20241015" class="toc-header">01.08.02.00 (20241015)</h2><p>old</p>
    <h2 id="h-0109010020251024" class="toc-header">01.09.01.00 (20251024)</h2>
    <h3 id="h-01090000-20250610-1">01.09.00.00</h3>
    <h3 id="h-improvements">Improvements</h3>
    <h2 id="h-20251024">A date, not a version</h2>
    <a href="#h-01090100-20251024">jump</a>`;
  const r = parseReleaseHistory(html);
  assert.deepEqual(
    r.map((x) => [x.version, x.date]),
    [
      ['01.09.01.00', '2025-10-24'],
      ['01.09.00.00', '2025-06-10'],
      ['01.08.02.00', '2024-10-15'],
    ],
  );
});

test('wiki release history: falls back to "version (date)" heading text', () => {
  const html = '<h2>Firmware 01.04.00.00（20241105）</h2><h2>01.05.01.00 (20250212)</h2><p>see 99.99.99.99</p>';
  const r = parseReleaseHistory(html);
  assert.deepEqual(
    r.map((x) => [x.version, x.date]),
    [
      ['01.05.01.00', '2025-02-12'],
      ['01.04.00.00', '2024-11-05'],
    ],
  );
  assert.deepEqual(parseReleaseHistory('<html>nothing here</html>'), []);
});

test('download page: versions with URL, notes and date; junk entries skipped', () => {
  const entry = {
    name: 'Bambu Lab X1 Series',
    versions: [
      {
        version: '01.08.02.00',
        url: 'https://public-cdn.example/upgrade/X1C_01.08.02.00.zip',
        release_notes_en: '<p>Old</p>',
        release_time: 1729000000,
      },
      {
        version: '01.09.01.00',
        url: 'https://public-cdn.example/upgrade/X1C%20offline_01.09.01.00.zip?sig=abc',
        release_notes_en: '<p><strong>New</strong></p><ul><li>Faster &amp; quieter</li><li>Fixes</li></ul>',
        release_time: '2025-10-24 10:00:00',
      },
      { version: 'beta', url: 'https://x/y.zip' },
      { version: '01.00.00.00', url: 'http://insecure/x.zip' },
    ],
  };
  const r = parseCatalogEntry(entry);
  assert.deepEqual(
    r.map((x) => x.version),
    ['01.09.01.00', '01.08.02.00', '01.00.00.00'],
  );
  assert.equal(r[0].date, '2025-10-24');
  assert.equal(r[0].notes, 'New\n\n• Faster & quieter\n• Fixes');
  assert.equal(r[1].date, '2024-10-15');
  assert.equal(r[2].url, null, 'only https downloads');
  assert.deepEqual(parseCatalogEntry(undefined), []);
  assert.deepEqual(parseCatalogEntry({ versions: 'nope' }), []);
});

test('newest release: wiki and download page merged, download page can be ahead', () => {
  const wiki = parseReleaseHistory('<h2 id="h-01090100-20251024">x</h2><h2 id="h-01090000-20250610">y</h2>');
  const cat = parseCatalogEntry({
    versions: [{ version: '01.09.01.00', url: 'https://cdn/a.zip', release_notes_en: 'Notes' }],
  });
  const n = newestRelease(wiki, cat)!;
  assert.equal(n.version, '01.09.01.00');
  assert.equal(n.url, 'https://cdn/a.zip');
  assert.equal(n.notes, 'Notes');
  assert.equal(n.date, '2025-10-24', 'date from the wiki when the download page has none');

  const ahead = parseCatalogEntry({ versions: [{ version: '01.10.00.00', url: 'https://cdn/b.zip' }] });
  assert.equal(newestRelease(wiki, ahead)!.version, '01.10.00.00');
  // Wiki only: version known, nothing to download.
  assert.equal(newestRelease(wiki, [])!.url, null);
  assert.equal(newestRelease([], []), null);
});

test('dates and notes', () => {
  assert.equal(isoDate('2024/12/10'), '2024-12-10');
  assert.equal(isoDate(1733788800000), '2024-12-10');
  assert.equal(isoDate('1733788800'), '2024-12-10');
  assert.equal(isoDate('soon'), null);
  assert.equal(notesToText('Line one<br>Line two&nbsp;&#8211; ok'), 'Line one\nLine two – ok');
  assert.equal(notesToText('<script>x()</script>'), null);
  assert.equal(notesToText(''), null);
});

test('file names come from the URL unchanged', () => {
  assert.equal(fileNameFromUrl('https://cdn/a/b/X1C_01.09.01.00_20251024.zip'), 'X1C_01.09.01.00_20251024.zip');
  assert.equal(fileNameFromUrl('https://cdn/a/P1%20offline.zip?x=1#y'), 'P1 offline.zip');
  assert.equal(fileNameFromUrl('https://cdn/a/'), null);
  assert.equal(fileNameFromUrl('https://cdn/a/%2F..%2Fevil.zip'), '..evil.zip');
});

test('SD card update: blocked while printing, without a card, on old firmware and on H2', () => {
  const ok = { key: 'x1' as const, online: true, state: 'idle' as const, sdcard: true, installed: '01.09.00.00' };
  assert.equal(sdUpdateBlocker(ok), null);
  assert.match(sdUpdateBlocker({ ...ok, state: 'printing' })!, /print has finished/);
  assert.match(sdUpdateBlocker({ ...ok, state: 'paused' })!, /print has finished/);
  assert.equal(sdUpdateBlocker({ ...ok, state: 'finished' }), null);
  assert.equal(sdUpdateBlocker({ ...ok, state: 'failed' }), null);
  assert.match(sdUpdateBlocker({ ...ok, sdcard: false })!, /microSD/);
  assert.equal(sdUpdateBlocker({ ...ok, sdcard: null }), null, 'unknown card: try, the FTP step will tell');
  assert.match(sdUpdateBlocker({ ...ok, online: false })!, /Connect/);
  assert.match(sdUpdateBlocker({ ...ok, installed: '01.08.01.00' })!, /01\.08\.02\.00/);
  assert.equal(sdUpdateBlocker({ ...ok, key: 'p1', installed: '01.07.00.00' }), null);
  assert.match(sdUpdateBlocker({ ...ok, key: 'p1', installed: '01.06.01.02' })!, /01\.07\.00\.00/);
  assert.match(sdUpdateBlocker({ ...ok, key: 'h2d' })!, /USB stick/);
  assert.match(sdUpdateBlocker({ ...ok, key: null })!, /model/);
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
