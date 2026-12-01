import type { ConnSnapshot } from './bambu/connection';
import { filamentColor } from './bambu/jobFilament';
import { errorIsAboutJob, JobState, PrinterStatus, Tray } from './bambu/state';
import { C, accentFor } from '@/theme/tokens';

export { filamentColor };

export function duration(min: number): string {
  if (min <= 0) return '0 min';
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function clockIn(min: number, now = new Date()): string {
  const t = new Date(now.getTime() + min * 60000);
  const hh = String(t.getHours()).padStart(2, '0');
  const mm = String(t.getMinutes()).padStart(2, '0');
  const sameDay = t.toDateString() === now.toDateString();
  if (sameDay) return `${hh}:${mm}`;
  const day = t.toLocaleDateString(undefined, { weekday: 'short' });
  return `${day} ${hh}:${mm}`;
}

export const STATE_LABEL: Record<JobState, string> = {
  idle: 'Ready',
  preparing: 'Preparing',
  printing: 'Printing',
  paused: 'Paused',
  finished: 'Finished',
  failed: 'Stopped',
  unknown: 'Unknown',
};

export function activeTray(p: PrinterStatus | null): Tray | null {
  if (!p) return null;
  for (const u of p.ams) for (const t of u.trays) if (t.active) return t;
  if (p.external?.active) return p.external;
  return null;
}

/**
 * The colour of the filament being printed (for the progress column), whatever the
 * accent setting; the job's state colour if the printer doesn't say.
 */
/** The progress column: the filament colour in every state, the state colour if unknown. */
export function progressColor(snap: ConnSnapshot): string {
  return filamentColor(snap.printer) ?? jobColor(snap);
}

/** Colour that represents the job right now. */
export function jobColor(snap: ConnSnapshot): string {
  const p = snap.printer;
  if (snap.status !== 'online' || !p) return C.faint;
  if (p.state === 'paused') return C.paused;
  // An error while loading filament after a print is not the print's: that stays green.
  if (p.state === 'failed' || (p.printError && errorIsAboutJob(p))) return C.danger;
  if (p.state === 'finished') return C.done;
  return accentFor(filamentColor(p));
}

/** One short line describing the connection, or null when all is well. */
export function connectionLine(snap: ConnSnapshot): string | null {
  if (snap.status === 'connecting' && !snap.printer) return 'Connecting…';
  if (snap.status === 'idle') return 'Not connected';
  if (snap.error) return snap.error;
  return null;
}

/** 1.2 MB, 340 KB, 2.1 GB. */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 && i > 0 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/** "3 Nov 2026" from a YYYY-MM-DD string. */
export function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** "Today 09:12", "27 Nov 18:42", or "2 Jan 2025" for older years. */
export function fileDate(t: Date, now = new Date()): string {
  const hh = String(t.getHours()).padStart(2, '0');
  const mm = String(t.getMinutes()).padStart(2, '0');
  const time = t.getHours() || t.getMinutes() ? ` ${hh}:${mm}` : '';
  if (t.toDateString() === now.toDateString()) return `Today${time}`;
  if (t.getFullYear() === now.getFullYear())
    return t.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + time;
  return t.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
