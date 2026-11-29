/**
 * Print events worth a notification, worked out from two printer reports in a row.
 * Pure: the watcher (src/store/printWatch.ts) feeds it and posts the notifications.
 */
import type { JobState, PrinterStatus } from './state';

export type PrintEvent =
  | { kind: 'finished'; job: string }
  | { kind: 'failed'; job: string; cancelled: boolean; code: string | null }
  | { kind: 'paused'; job: string; reason: string | null }
  | { kind: 'attention'; job: string; codes: string[] }
  | { kind: 'firstLayer'; job: string };

export type EventKind = PrintEvent['kind'];

/** What has been said about the current job, so nothing is said twice. */
export interface JobMemory {
  /** HMS codes already reported for this job. */
  hms: Set<string>;
  firstLayer: boolean;
}

export const newMemory = (): JobMemory => ({ hms: new Set(), firstLayer: false });

export const isJobActive = (s: JobState | undefined | null) =>
  s === 'preparing' || s === 'printing' || s === 'paused';

/** The print error Bambu printers report when someone stops a print. */
const CANCELLED = '0300_400C';

/** Pauses the user asked for: no notification. */
const USER_PAUSE = 'Paused by user';

export function detectEvents(prev: PrinterStatus | null, next: PrinterStatus, mem: JobMemory): PrintEvent[] {
  // The first report after connecting only sets the baseline: an old "finished" or an
  // HMS message that was already there isn't news.
  if (!prev) {
    next.hms.forEach((h) => mem.hms.add(h.code));
    if (next.layer >= 2) mem.firstLayer = true;
    return [];
  }
  const job = next.jobName || prev.jobName || 'Print';
  const wasActive = isJobActive(prev.state);
  const active = isJobActive(next.state);

  // A new job starts with a clean slate (messages that were already showing stay quiet).
  if (!wasActive && active) {
    mem.hms = new Set(next.hms.map((h) => h.code));
    mem.firstLayer = next.layer >= 2;
    return [];
  }

  const out: PrintEvent[] = [];
  if (wasActive && next.state === 'finished') out.push({ kind: 'finished', job });
  if (wasActive && next.state === 'failed') {
    const code = next.printError;
    out.push({ kind: 'failed', job, cancelled: code?.toUpperCase() === CANCELLED, code });
  }
  if (wasActive && prev.state !== 'paused' && next.state === 'paused' && next.stage !== USER_PAUSE) {
    out.push({ kind: 'paused', job, reason: next.stage });
  }
  if (active) {
    const fresh = next.hms.map((h) => h.code).filter((c) => !mem.hms.has(c));
    fresh.forEach((c) => mem.hms.add(c));
    // A pause usually comes with its HMS message: the pause notification covers it.
    if (fresh.length && !out.some((e) => e.kind === 'paused')) out.push({ kind: 'attention', job, codes: fresh });
  }
  if (
    next.state === 'printing' &&
    !mem.firstLayer &&
    prev.layer <= 1 &&
    next.layer >= 2 &&
    next.totalLayers > 2
  ) {
    mem.firstLayer = true;
    out.push({ kind: 'firstLayer', job });
  }
  return out;
}

const duration = (min: number) =>
  min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min` : `${Math.max(1, min)} min`;

/** Notification title and text for an event on printer `name`. */
export function describeEvent(e: PrintEvent, name: string): { title: string; text: string; error: boolean } {
  switch (e.kind) {
    case 'finished':
      return { title: `${name}: print finished`, text: e.job, error: false };
    case 'failed':
      return e.cancelled
        ? { title: `${name}: print stopped`, text: e.job, error: false }
        : {
            title: `${name}: print failed`,
            text: e.code ? `${e.job}. Printer error ${e.code}.` : e.job,
            error: true,
          };
    case 'paused':
      return {
        title: `${name}: print paused`,
        text: e.reason ? `${e.reason.replace(/^Paused:\s*/, '').replace(/^./, (c) => c.toUpperCase())}. ${e.job}` : e.job,
        error: true,
      };
    case 'attention':
      return {
        title: `${name} needs attention`,
        text: `Printer message ${e.codes.join(', ')}. ${e.job}`,
        error: true,
      };
    case 'firstLayer':
      return { title: `${name}: first layer done`, text: `Have a look at it. ${e.job}`, error: false };
  }
}

/** One line for the ongoing "watching" notification. */
export function progressLine(p: PrinterStatus): string {
  const pct = `${Math.round(p.progress)}%`;
  if (p.state === 'paused') return `Paused at ${pct}`;
  if (p.state === 'preparing') return p.stage ?? 'Getting ready';
  return p.remainingMin > 0 ? `${pct}, ${duration(p.remainingMin)} left` : pct;
}
