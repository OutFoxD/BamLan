/**
 * Picks the newest BamLan APK from GitHub's release list (pure, `npm run test:update`).
 * Releases are tagged `v1.2.3`, may be prereleases (every build so far is), and carry
 * one `.apk` asset.
 */

export const RELEASES_REPO = 'OutFoxD/BamLan';
export const RELEASES_API = `https://api.github.com/repos/${RELEASES_REPO}/releases?per_page=20`;

/** The parts of GitHub's release JSON that are used. */
export interface GitHubRelease {
  tag_name: string;
  draft?: boolean;
  html_url?: string;
  body?: string | null;
  published_at?: string | null;
  assets?: { name: string; browser_download_url: string; size: number; digest?: string | null }[];
}

export interface AppUpdate {
  version: string;
  url: string;
  size: number;
  /** Hex SHA-256 of the APK, when GitHub lists one. */
  sha256?: string;
  /** The release page. */
  page?: string;
  notes?: string;
}

/** "v1.2.3" or "1.2.3" → [1, 2, 3]; null if it isn't a version. */
export function parseVersion(v: string): number[] | null {
  const m = /^v?(\d+(?:\.\d+)*)$/.exec(v.trim());
  return m ? m[1].split('.').map(Number) : null;
}

/** Negative if a is older than b, 0 if equal, positive if newer. Unparseable counts as oldest. */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return (x ? 1 : 0) - (y ? 1 : 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** The newest release with an APK that's newer than `current`, or null. */
export function pickUpdate(releases: GitHubRelease[], current: string): AppUpdate | null {
  let best: AppUpdate | null = null;
  for (const r of releases) {
    if (r.draft || !parseVersion(r.tag_name)) continue;
    const version = r.tag_name.replace(/^v/, '');
    if (compareVersions(version, current) <= 0) continue;
    if (best && compareVersions(version, best.version) <= 0) continue;
    const apks = (r.assets ?? []).filter((a) => a.name.toLowerCase().endsWith('.apk') && a.size > 0);
    const apk = apks.find((a) => a.name === `bamlan-${version}.apk`) ?? apks[0];
    if (!apk) continue;
    const digest = /^sha256:([0-9a-f]{64})$/i.exec(apk.digest ?? '');
    best = {
      version,
      url: apk.browser_download_url,
      size: apk.size,
      sha256: digest ? digest[1].toLowerCase() : undefined,
      page: r.html_url,
      notes: r.body?.trim() || undefined,
    };
  }
  return best;
}

/** The release notes as a few short lines for the app ("- Fixed …"), without the build line. */
export function noteLines(notes: string | undefined, max = 6): string[] {
  if (!notes) return [];
  const lines = notes
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^[-*] /.test(l))
    .map((l) => l.replace(/^[-*] /, ''));
  if (lines.length <= max) return lines;
  return [...lines.slice(0, max - 1), `and ${lines.length - max + 1} more`];
}
