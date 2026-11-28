/**
 * Firmware versions and offline (SD card) updates. Pure logic, no network:
 * the screen fetches the pages and hands them to the parsers here.
 *
 * Where versions come from:
 *  - Bambu Lab's wiki release history: newest version per model. The wiki has
 *    no bot check, so a plain fetch works.
 *  - bambulab.com's firmware download page: download URLs and release notes.
 *    It sits behind a browser check, so the app reads it from inside a hidden
 *    WebView (see FirmwareCatalog) and passes `printerMap[key]` here.
 */
import type { PrinterModel } from './models';
import type { JobState } from './state';

/** Bambu Lab's own names for a firmware line. P1P and P1S share one, as do X1 and X1 Carbon. */
export type FirmwareKey = 'x1' | 'x1e' | 'p1' | 'p2s' | 'a1' | 'a1-mini' | 'h2d' | 'h2d-pro' | 'h2s' | 'h2c';

export interface Release {
  version: string;
  /** YYYY-MM-DD, when known. */
  date: string | null;
  /** Download URL of the offline package, when the download page was readable. */
  url: string | null;
  /** Plain-text release notes. */
  notes: string | null;
}

export function firmwareKeyFor(model: PrinterModel | undefined, productName?: string | null): FirmwareKey | null {
  switch (model) {
    case 'X1C':
    case 'X1':
      return 'x1';
    case 'X1E':
      return 'x1e';
    case 'P1S':
    case 'P1P':
      return 'p1';
    case 'P2S':
      return 'p2s';
    case 'A1':
      return 'a1';
    case 'A1MINI':
      return 'a1-mini';
    case 'H2D':
      return /pro/i.test(productName ?? '') ? 'h2d-pro' : 'h2d';
    case 'H2S':
      return 'h2s';
    case 'H2C':
      return 'h2c';
    default:
      return null;
  }
}

const WIKI = 'https://wiki.bambulab.com';

const HISTORY_PATHS: Record<FirmwareKey, string> = {
  x1: '/en/x1/manual/X1-X1C-firmware-release-history',
  x1e: '/en/x1/manual/X1E-firmware-release-history',
  p1: '/en/p1/manual/p1p-firmware-release-history',
  p2s: '/en/p2s/manual/p2s-firmware-release-history',
  a1: '/en/a1/manual/a1-firmware-release-history',
  'a1-mini': '/en/a1-mini/manual/a1-mini-firmware-release-history',
  h2d: '/en/h2d/manual/h2d-firmware-release-history',
  'h2d-pro': '/en/h2d-pro/manual/firmware-release-history',
  h2s: '/en/h2s/manual/h2s-firmware-release-history',
  h2c: '/en/h2c/manual/h2c-firmware-release-history',
};

/** Bambu Lab's step-by-step guides for updating from a card. */
const GUIDE_PATHS: Partial<Record<FirmwareKey, string>> = {
  x1: '/en/x1/manual/X1-firmware-update-from-SD-card',
  p1: '/en/p1/manual/P1-firmware-update-from-SD-card',
  a1: '/en/a1/manual/a1-firmware-update-from-SD-card',
  'a1-mini': '/en/a1-mini/manual/a1-mini-firmware-update-from-SD-card',
};

export const historyUrl = (key: FirmwareKey) => WIKI + HISTORY_PATHS[key];
export const guideUrl = (key: FirmwareKey) => WIKI + (GUIDE_PATHS[key] ?? '/en/general/update-firmware-from-sd-card');
export const downloadPageUrl = (key: FirmwareKey) => `https://bambulab.com/en/support/firmware-download/${key}`;
/** The page the hidden WebView opens; it carries the Next.js build id for the data URLs. */
export const CATALOG_PAGE = 'https://bambulab.com/en/support/firmware-download/all';

/**
 * Oldest firmware that can update itself from a microSD card. H2 printers use
 * a USB stick instead, which the app can't reach.
 */
const SD_MIN: Partial<Record<FirmwareKey, string>> = {
  x1: '01.08.02.00',
  x1e: '01.01.02.00',
  p1: '01.07.00.00',
  a1: '01.04.00.00',
  'a1-mini': '01.04.00.00',
};

export type UpdateMedium = 'sd' | 'usb' | 'unknown';

export function updateMedium(key: FirmwareKey): UpdateMedium {
  if (SD_MIN[key]) return 'sd';
  if (key.startsWith('h2')) return 'usb';
  return 'unknown';
}

export const sdMinimum = (key: FirmwareKey) => SD_MIN[key] ?? null;

// ---------------------------------------------------------------------------
// Versions

/** "1.9.1" → "01.09.01.00". Returns null for anything that isn't a version. */
export function normalizeVersion(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const m = /^\s*v?(\d{1,2})\.(\d{1,2})\.(\d{1,2})(?:\.(\d{1,2}))?\s*$/i.exec(v);
  if (!m) return null;
  return [m[1], m[2], m[3], m[4] ?? '0'].map((p) => p.padStart(2, '0')).join('.');
}

/** Negative if a is older than b, 0 if equal, positive if newer. Unparseable versions sort oldest. */
export function compareVersions(a: string | null | undefined, b: string | null | undefined): number {
  const pa = parts(a);
  const pb = parts(b);
  if (!pa || !pb) return (pa ? 1 : 0) - (pb ? 1 : 0);
  for (let i = 0; i < 4; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

function parts(v: string | null | undefined): number[] | null {
  if (!v) return null;
  const p = v.trim().split('.').map(Number);
  if (!p.length || p.length > 4 || p.some((n) => !Number.isInteger(n) || n < 0)) return null;
  while (p.length < 4) p.push(0);
  return p;
}

const pairs = (digits: string) => digits.match(/\d\d/g)!.join('.');
const isoFromDigits = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
/** Bambu versions start at 00–09; this keeps dates and other numbers out. */
const plausible = (v: string) => Number(v.slice(0, 2)) <= 9;
const plausibleDate = (d: string) => /^20\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(d);

/**
 * Versions in a wiki release-history page, newest first. The wiki gives each
 * release heading an anchor like `h-01090100-20251024` (version, date);
 * headings written as "01.09.01.00 (20251024)" are the fallback.
 */
export function parseReleaseHistory(html: string): Release[] {
  const found = new Map<string, string | null>();
  const add = (version: string, date: string | null) => {
    if (!plausible(version)) return;
    if (!found.has(version) || (!found.get(version) && date)) found.set(version, date);
  };
  for (const m of html.matchAll(/\bid="h-(\d{8})(?:-?(\d{8}))?(?=[-"])/g)) {
    add(pairs(m[1]), m[2] && plausibleDate(m[2]) ? isoFromDigits(m[2]) : null);
  }
  if (!found.size) {
    for (const m of html.matchAll(/(\d{2}\.\d{2}\.\d{2}\.\d{2})\s*[(（]\s*(\d{8})\s*[)）]/g)) {
      add(m[1], plausibleDate(m[2]) ? isoFromDigits(m[2]) : null);
    }
  }
  return [...found]
    .map(([version, date]) => ({ version, date, url: null, notes: null }))
    .sort((a, b) => compareVersions(b.version, a.version));
}

/** Releases from the download page's `printerMap[key]`, newest first. */
export function parseCatalogEntry(entry: unknown): Release[] {
  const versions = (entry as { versions?: unknown })?.versions;
  if (!Array.isArray(versions)) return [];
  const out: Release[] = [];
  for (const v of versions) {
    const version = normalizeVersion(v?.version);
    if (!version) continue;
    const url = typeof v.url === 'string' && /^https:\/\//.test(v.url) ? v.url : null;
    out.push({ version, date: isoDate(v.release_time), url, notes: notesToText(v.release_notes_en) });
  }
  return out.sort((a, b) => compareVersions(b.version, a.version));
}

/** The newest release either source knows, with the download URL and notes attached where possible. */
export function newestRelease(wiki: Release[], catalog: Release[]): Release | null {
  const all = [...wiki, ...catalog].sort((a, b) => compareVersions(b.version, a.version));
  const top = all[0];
  if (!top) return null;
  const fromCatalog = catalog.find((r) => r.version === top.version);
  const fromWiki = wiki.find((r) => r.version === top.version);
  return {
    version: top.version,
    date: fromCatalog?.date ?? fromWiki?.date ?? null,
    url: fromCatalog?.url ?? null,
    notes: fromCatalog?.notes ?? null,
  };
}

/** Accepts "2025-10-24", "2025/10/24 10:00", or a Unix time in seconds or milliseconds. */
export function isoDate(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
    const d = new Date(v < 1e11 ? v * 1000 : v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  if (typeof v !== 'string') return null;
  const m = /(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(v);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if (/^\d{10,13}$/.test(v.trim())) return isoDate(Number(v));
  return null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Release notes arrive as HTML (sometimes Markdown-ish); turns them into readable plain text. */
export function notesToText(html: unknown): string | null {
  if (typeof html !== 'string' || !html.trim()) return null;
  const text = html
    .replace(/\r/g, '')
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '\n• ')
    .replace(/<\s*\/\s*(p|div|h\d|ul|ol|tr)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
      }
      return ENTITIES[e.toLowerCase()] ?? all;
    })
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text || null;
}

/** The download's own file name: the printer expects the package exactly as Bambu Lab ships it. */
export function fileNameFromUrl(url: string): string | null {
  const path = url.split(/[?#]/)[0];
  let name = path.slice(path.lastIndexOf('/') + 1);
  try {
    name = decodeURIComponent(name);
  } catch {
    // keep it encoded
  }
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\\/\u0000-\u001f]/g, '').trim();
  return name && name !== '.' && name !== '..' ? name : null;
}

// ---------------------------------------------------------------------------
// Can we put an update on the card right now?

export function sdUpdateBlocker(o: {
  key: FirmwareKey | null;
  online: boolean;
  state: JobState | null;
  sdcard: boolean | null;
  installed: string | null;
}): string | null {
  if (!o.key) return 'BamLan doesn’t know which firmware this printer takes. Pick its model in the printer settings.';
  const medium = updateMedium(o.key);
  if (medium === 'usb')
    return 'H2 printers update from a USB stick, which BamLan can’t write to. Download the package and copy it to a stick instead.';
  if (medium === 'unknown') return 'BamLan can’t copy firmware to this printer yet. Use the download page instead.';
  if (!o.online) return 'Connect to the printer first.';
  if (o.state === 'printing' || o.state === 'paused' || o.state === 'preparing')
    return 'Wait until the print has finished.';
  if (o.sdcard === false) return 'Put a microSD card in the printer first.';
  const min = SD_MIN[o.key]!;
  if (o.installed && compareVersions(o.installed, min) < 0)
    return `Updating from the card needs firmware ${min} or newer on the printer. Update it online once first.`;
  return null;
}
