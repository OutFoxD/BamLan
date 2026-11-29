/**
 * Print events worth a notification, worked out from two printer reports in a row.
 * Pure: the watcher (src/store/printWatch.ts) feeds it and posts the notifications.
 */
import { hmsLevel, hmsText, printErrorText } from './messages';
import type { PrinterModel } from './models';
import type { JobState, PrinterStatus } from './state';

export type PrintEvent =
  | { kind: 'finished'; job: string }
  | { kind: 'failed'; job: string; cancelled: boolean; code: string | null }
  | { kind: 'paused'; job: string; reason: string | null; code: string | null }
  | { kind: 'attention'; job: string; codes: string[]; printError: string | null }
  | { kind: 'firstLayer'; job: string };

export type EventKind = PrintEvent['kind'];

/** What has been said about the current job, so nothing is said twice. */
export interface JobMemory {
  /** HMS codes and print errors already reported for this job. */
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
    if (next.printError) mem.hms.add(next.printError);
    if (next.layer >= 2) mem.firstLayer = true;
    return [];
  }
  const job = next.jobName || prev.jobName || 'Print';
  const wasActive = isJobActive(prev.state);
  const active = isJobActive(next.state);

  // A new job starts with a clean slate (messages that were already showing stay quiet).
  if (!wasActive && active) {
    mem.hms = new Set(next.hms.map((h) => h.code));
    if (next.printError) mem.hms.add(next.printError);
    mem.firstLayer = next.layer >= 2;
    return [];
  }

  const out: PrintEvent[] = [];
  if (wasActive && next.state === 'finished') out.push({ kind: 'finished', job });
  if (wasActive && next.state === 'failed') {
    const code = next.printError;
    out.push({ kind: 'failed', job, cancelled: code?.toUpperCase() === CANCELLED, code });
  }
  const pausedNow = wasActive && prev.state !== 'paused' && next.state === 'paused';
  if (pausedNow && (next.stage !== USER_PAUSE || next.printError)) {
    out.push({ kind: 'paused', job, reason: next.stage, code: next.printError });
  }
  if (active) {
    // Info-level HMS messages (level 4) aren't worth a notification.
    const fresh = next.hms
      .map((h) => h.code)
      .filter((c) => !mem.hms.has(c))
      .filter((c) => {
        mem.hms.add(c);
        return hmsLevel(c) !== 4;
      });
    const newError = next.printError && !mem.hms.has(next.printError) ? next.printError : null;
    if (next.printError) mem.hms.add(next.printError);
    // A pause usually comes with its message: the pause notification covers it.
    if ((fresh.length || newError) && !out.some((e) => e.kind === 'paused'))
      out.push({ kind: 'attention', job, codes: fresh, printError: newError });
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
export function describeEvent(
  e: PrintEvent,
  name: string,
  model?: PrinterModel | null,
): { title: string; text: string; error: boolean } {
  switch (e.kind) {
    case 'finished':
      return { title: `${name}: print finished`, text: e.job, error: false };
    case 'failed': {
      if (e.cancelled) return { title: `${name}: print stopped`, text: e.job, error: false };
      const why = printErrorText(e.code, model) ?? (e.code ? `Printer error ${e.code}.` : null);
      return { title: `${name}: print failed`, text: why ? `${why}\n${e.job}` : e.job, error: true };
    }
    case 'paused': {
      const why =
        printErrorText(e.code, model) ??
        (e.reason && e.reason.startsWith('Paused') ? sentence(e.reason.replace(/^Paused:\s*/, '')) : null);
      return { title: `${name}: print paused`, text: why ? `${why}\n${e.job}` : e.job, error: true };
    }
    case 'attention': {
      const lines = [
        ...(e.printError ? [printErrorText(e.printError, model) ?? `Printer error ${e.printError}.`] : []),
        ...e.codes.map((c) => hmsText(c, model) ?? `Printer message ${c}.`),
      ];
      return { title: `${name} needs attention`, text: `${lines.join('\n')}\n${e.job}`, error: true };
    }
    case 'firstLayer':
      return { title: `${name}: first layer done`, text: `Have a look at it.\n${e.job}`, error: false };
  }
}

const sentence = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}.`;

/** One line for the ongoing "watching" notification. */
export function progressLine(p: PrinterStatus): string {
  const pct = `${Math.round(p.progress)}%`;
  if (p.state === 'paused') return `Paused at ${pct}`;
  if (p.state === 'preparing') return p.stage ?? 'Getting ready';
  return p.remainingMin > 0 ? `${pct}, ${duration(p.remainingMin)} left` : pct;
}
