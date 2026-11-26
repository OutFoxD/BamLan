import type { ConnSnapshot } from './bambu/connection';
import type { JobState, PrinterStatus, Tray } from './bambu/state';
import { C, accentFor } from '@/theme/tokens';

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

/** Colour that represents the job right now. */
export function jobColor(snap: ConnSnapshot): string {
  const p = snap.printer;
  if (snap.status !== 'online' || !p) return C.faint;
  if (p.state === 'paused') return C.paused;
  if (p.state === 'failed' || p.printError) return C.danger;
  if (p.state === 'finished') return C.done;
  return accentFor(activeTray(p)?.color);
}

/** One short line describing the connection, or null when all is well. */
export function connectionLine(snap: ConnSnapshot): string | null {
  if (snap.status === 'connecting' && !snap.printer) return 'Connecting…';
  if (snap.status === 'idle') return 'Not connected';
  if (snap.error) return snap.error;
  return null;
}
