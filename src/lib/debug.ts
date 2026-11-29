/**
 * In-memory debug log (last 3000 lines), shown in Settings > Debug log and shareable
 * as text. Nothing is written to disk or sent anywhere.
 *
 * Secrets never enter it: access codes and serial numbers are registered with
 * `addSecret` and masked in every line, and FTP `PASS` lines are masked outright.
 */

export interface DebugLine {
  t: number;
  tag: string;
  text: string;
}

const MAX_LINES = 3000;
const lines: DebugLine[] = [];
const listeners = new Set<() => void>();
const secrets = new Map<string, string>();
let version = 0;

/** Masks `value` wherever it shows up. Short values (< 4 chars) are ignored. */
export function addSecret(value: string | undefined | null, keepTail = 0) {
  const v = (value ?? '').trim();
  if (v.length < 4 || secrets.has(v)) return;
  secrets.set(v, keepTail > 0 ? `…${v.slice(-keepTail)}` : '***');
}

export function redact(text: string): string {
  let out = text.replace(/\bPASS\s+\S+/g, 'PASS ***');
  for (const [secret, mask] of secrets) out = out.split(secret).join(mask);
  return out;
}

export function describeError(e: unknown): string {
  if (e instanceof Error) {
    const code = (e as { code?: unknown }).code;
    return `${e.name}: ${e.message}${code !== undefined && code !== '' ? ` (code ${String(code)})` : ''}`;
  }
  return String(e);
}

/** Adds one line. `tag` names the part of the app: ftps, tls, mqtt, camera, firmware, sd, app. */
export function dbg(tag: string, text: string) {
  lines.push({ t: Date.now(), tag, text: redact(text) });
  if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
  version++;
  listeners.forEach((l) => l());
}

export function dbgError(tag: string, what: string, e: unknown) {
  dbg(tag, `${what}: ${describeError(e)}`);
}

export function getLines(): readonly DebugLine[] {
  return lines;
}

export function getVersion() {
  return version;
}

export function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function clearLog() {
  lines.length = 0;
  version++;
  listeners.forEach((l) => l());
}

function stamp(t: number) {
  const d = new Date(t);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

/** The whole log as text, with a header the sender can't forget to add. */
export function dumpLog(header: string[] = []): string {
  return [...header, '', ...lines.map((l) => `${stamp(l.t)} [${l.tag}] ${l.text}`)].join('\n');
}
