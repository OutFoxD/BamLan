/**
 * Which filament a job prints with, kept after the printer unloads it.
 *
 * X1 printers pull the filament back into the AMS when a print ends or is stopped, and a
 * run-out pause leaves nothing loaded, so the loaded tray (`tray_now`) says nothing then.
 * This remembers the tray (and its colour) each job printed with, per printer, across
 * reports and app restarts (the store saves it), so finished, stopped and paused jobs keep
 * their filament colour. Pure apart from the memory map; `npm run test:filament`.
 */
import { isActive, PrinterStatus, TrayRef, trayAt } from './state';

export interface JobMemory {
  job: string;
  amsId: number;
  slot: number;
  color: string;
}

const HEX = /^#[0-9A-Fa-f]{6}$/;

function loadedTray(s: PrinterStatus) {
  for (const u of s.ams) for (const t of u.trays) if (t.active && !t.empty) return t;
  if (s.external?.active && !s.external.empty) return s.external;
  return null;
}

/**
 * The job's tray for this report, given what was remembered for this printer.
 * `memory` comes back when it should be remembered (a job printing from a loaded tray).
 */
export function pickJobTray(
  mem: JobMemory | undefined,
  s: PrinterStatus,
): { ref: TrayRef | null; color: string | null; memory?: JobMemory } {
  const job = s.jobName;
  const loaded = loadedTray(s);
  if (loaded && HEX.test(loaded.color)) {
    const ref = { amsId: loaded.amsId, slot: loaded.slot };
    const memory = isActive(s.state) && job ? { job, ...ref, color: loaded.color } : undefined;
    return { ref, color: loaded.color, memory };
  }
  // Nothing loaded: the same job's tray, if it was seen printing.
  if (mem && job && mem.job === job && s.state !== 'idle') {
    const t = trayAt(s, mem);
    const color = t && !t.empty && HEX.test(t.color) ? t.color : mem.color;
    return { ref: { amsId: mem.amsId, slot: mem.slot }, color };
  }
  // The printer's own hints: the tray it's about to load, or the one it just had.
  for (const ref of isActive(s.state) ? [s.trayTarget, s.trayPrevious] : [s.trayPrevious]) {
    const t = trayAt(s, ref);
    if (ref && t && !t.empty && HEX.test(t.color)) return { ref, color: t.color };
  }
  return { ref: null, color: null };
}

/**
 * The colour of the filament the job prints with, or last printed with: the loaded tray,
 * else the job's tray (X1 printers unload at the end), else the colour that tray had.
 * Null when unknown. Reads the trays as shown, holds included, so an edited spool colour
 * shows at once.
 */
export function filamentColor(p: PrinterStatus | null): string | null {
  if (!p) return null;
  const t = loadedTray(p) ?? trayAt(p, p.jobTray);
  const c = t && !t.empty ? t.color : p.jobFilament;
  return c && HEX.test(c) ? c : null;
}

const memories = new Map<string, JobMemory>();
let persist: ((all: Record<string, JobMemory>) => void) | null = null;

/** Called once by the store with what it saved, and how to save changes. */
export function loadJobMemories(saved: Record<string, JobMemory>, save: (all: Record<string, JobMemory>) => void) {
  for (const [id, m] of Object.entries(saved)) {
    if (m && typeof m.job === 'string' && HEX.test(m.color)) memories.set(id, m);
  }
  persist = save;
}

/** Sets `jobTray` and `jobFilament` on a freshly normalized report from printer `id`. */
export function applyJobFilament(id: string, s: PrinterStatus): PrinterStatus {
  const r = pickJobTray(memories.get(id), s);
  s.jobTray = r.ref;
  s.jobFilament = r.color;
  const old = memories.get(id);
  if (
    r.memory &&
    (!old || old.job !== r.memory.job || old.amsId !== r.memory.amsId || old.slot !== r.memory.slot || old.color !== r.memory.color)
  ) {
    memories.set(id, r.memory);
    persist?.(Object.fromEntries(memories));
  }
  return s;
}

/** A printer was removed. */
export function forgetJobMemory(id: string) {
  if (memories.delete(id)) persist?.(Object.fromEntries(memories));
}
