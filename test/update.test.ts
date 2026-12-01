/**
 * Picking the app update from GitHub's release list.
 * Run: npm run test:update
 */
import assert from 'node:assert/strict';

import { compareVersions, GitHubRelease, noteLines, parseVersion, pickUpdate } from '../src/lib/update/releases';

const DIGEST = 'a'.repeat(64);

const release = (tag: string, extra: Partial<GitHubRelease> = {}): GitHubRelease => ({
  tag_name: tag,
  html_url: `https://github.com/OutFoxD/BamLan/releases/tag/${tag}`,
  body: `Changes since the last build:\n- One thing\n- Another\n\nPreview build from commit abc1234.`,
  assets: [
    {
      name: `bamlan-${tag.replace(/^v/, '')}.apk`,
      browser_download_url: `https://github.com/OutFoxD/BamLan/releases/download/${tag}/bamlan.apk`,
      size: 16_266_180,
      digest: `sha256:${DIGEST}`,
    },
  ],
  ...extra,
});

const tests: [string, () => void][] = [
  [
    'versions compare by number, not text',
    () => {
      assert.deepEqual(parseVersion('v1.2.10'), [1, 2, 10]);
      assert.equal(parseVersion('1.2.3-beta'), null);
      assert.ok(compareVersions('1.1.10', '1.1.9') > 0);
      assert.ok(compareVersions('v1.2', '1.1.99') > 0);
      assert.equal(compareVersions('1.1', '1.1.0'), 0);
      assert.ok(compareVersions('garbage', '0.0.1') < 0);
    },
  ],
  [
    'picks the newest release that is newer than this one, prereleases included',
    () => {
      const u = pickUpdate([release('v1.1.5'), release('v1.1.7'), release('v1.1.6')], '1.1.4');
      assert.equal(u?.version, '1.1.7');
      assert.equal(u?.size, 16_266_180);
      assert.equal(u?.sha256, DIGEST);
      assert.match(u?.url ?? '', /v1\.1\.7/);
    },
  ],
  [
    'nothing when this version is the newest, or newer than any release',
    () => {
      assert.equal(pickUpdate([release('v1.1.4'), release('v1.1.3')], '1.1.4'), null);
      assert.equal(pickUpdate([release('v1.1.4')], '1.2.0'), null);
      assert.equal(pickUpdate([], '1.0.0'), null);
    },
  ],
  [
    'skips drafts, odd tags and releases without an APK',
    () => {
      const u = pickUpdate(
        [
          release('v2.0.0', { draft: true }),
          release('nightly'),
          release('v1.9.0', { assets: [{ name: 'notes.txt', browser_download_url: 'x', size: 10 }] }),
          release('v1.8.0', { assets: [] }),
          release('v1.5.0'),
        ],
        '1.1.4',
      );
      assert.equal(u?.version, '1.5.0');
    },
  ],
  [
    'prefers bamlan-<version>.apk; no digest means no checksum',
    () => {
      const u = pickUpdate(
        [
          release('v1.2.0', {
            assets: [
              { name: 'other.apk', browser_download_url: 'https://example.invalid/other.apk', size: 5 },
              { name: 'bamlan-1.2.0.apk', browser_download_url: 'https://example.invalid/right.apk', size: 7 },
            ],
          }),
        ],
        '1.1.4',
      );
      assert.equal(u?.url, 'https://example.invalid/right.apk');
      assert.equal(u?.sha256, undefined);
    },
  ],
  [
    'release notes: only the list lines, capped',
    () => {
      assert.deepEqual(noteLines(release('v1.0.0').body ?? undefined), ['One thing', 'Another']);
      const many = Array.from({ length: 9 }, (_, i) => `- Change ${i + 1}`).join('\n');
      const lines = noteLines(many, 4);
      assert.equal(lines.length, 4);
      assert.equal(lines[3], 'and 6 more');
      assert.deepEqual(noteLines(undefined), []);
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
