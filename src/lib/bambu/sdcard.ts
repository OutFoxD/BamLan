/**
 * The printer's SD card over FTPS, shared by the SD card browser and the
 * firmware screen. Printers allow only a few FTP sessions, so each printer
 * gets one connection: opened on first use, reused while busy, closed after a
 * short idle time. The FTPS client already runs one command at a time.
 */
import { dbg, dbgError } from '../debug';
import { DataMode, dataModesFor, FtpEntry, FtpError, FtpsClient, FtpsConfig } from '../net/ftps';
import type { PrinterConfig } from './connection';
import type { PrinterModel } from './models';

export type { FtpEntry } from '../net/ftps';

export type Sink = (chunk: Uint8Array) => Promise<void> | void;
export type Source = () => Promise<Uint8Array | null>;

export interface SdCard {
  /** The demo printer's pretend card: nothing really moves. */
  readonly demo: boolean;
  list(path: string): Promise<FtpEntry[]>;
  /** Streams a file into `sink`; resolves with the byte count. */
  download(path: string, sink: Sink, onProgress?: (bytes: number) => void): Promise<number>;
  /** Writes `source` to `path`; resolves with the byte count once the printer confirms. */
  upload(path: string, source: Source, onProgress?: (bytes: number) => void): Promise<number>;
  delete(path: string): Promise<void>;
  /** Free space in bytes, when the printer says. */
  freeSpace(): Promise<number | null>;
  /** Stops whatever is running and drops the connection. */
  cancel(): void;
  /** What the card is doing while it connects ("Logging in…"), or null. */
  subscribeStatus(listener: (status: string | null) => void): () => void;
}

export type FtpsOpeners = Pick<FtpsConfig, 'openControl' | 'openData'>;

/** What worked last time, per printer: the next connection tries it first. */
export interface ModeMemory {
  get(printerId: string): DataMode | undefined;
  set(printerId: string, mode: DataMode): void;
}

const inMemory = new Map<string, DataMode>();
const memoryOnly: ModeMemory = { get: (id) => inMemory.get(id), set: (id, m) => void inMemory.set(id, m) };

export class FtpsSdCard implements SdCard {
  readonly demo = false;
  private client: FtpsClient | null = null;
  private opening: Promise<FtpsClient> | null = null;
  private busy = 0;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private status: string | null = null;
  private statusListeners = new Set<(s: string | null) => void>();

  constructor(
    private readonly config: PrinterConfig,
    private readonly model: () => PrinterModel | undefined,
    private readonly openers: FtpsOpeners,
    private readonly idleMs = 20_000,
    private readonly memory: ModeMemory = memoryOnly,
  ) {}

  subscribeStatus(listener: (status: string | null) => void) {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private setStatus(s: string | null) {
    this.status = s;
    this.statusListeners.forEach((l) => l(s));
  }

  list(path: string) {
    return this.run((c) => c.list(path), true);
  }

  download(path: string, sink: Sink, onProgress?: (bytes: number) => void) {
    return this.run((c) => c.download(path, sink, onProgress), false);
  }

  upload(path: string, source: Source, onProgress?: (bytes: number) => void) {
    return this.run((c) => c.upload(path, source, onProgress), false);
  }

  delete(path: string) {
    return this.run((c) => c.delete(path), false);
  }

  freeSpace() {
    return this.run((c) => c.freeSpace(), true);
  }

  cancel() {
    clearTimeout(this.idleTimer);
    this.client?.close();
    this.client = null;
  }

  private modes(): DataMode[] {
    const base = dataModesFor(this.model());
    const first = this.memory.get(this.config.id);
    return first ? [first, ...base.filter((m) => m !== first)] : base;
  }

  private connect(): Promise<FtpsClient> {
    if (this.client && !this.client.isClosed) return Promise.resolve(this.client);
    this.opening ??= FtpsClient.open(
      {
        host: this.config.host.trim(),
        password: this.config.accessCode.trim(),
        ...this.openers,
        timeoutMs: 10_000,
      },
      this.modes(),
      (step) => this.setStatus(step),
    )
      .then((c) => {
        dbg('sd', `connected, mode ${c.mode}`);
        this.client = c;
        this.memory.set(this.config.id, c.mode);
        return c;
      })
      .finally(() => {
        this.opening = null;
        this.setStatus(null);
      });
    return this.opening;
  }

  private async run<T>(fn: (c: FtpsClient) => Promise<T>, repeatable: boolean): Promise<T> {
    this.busy++;
    clearTimeout(this.idleTimer);
    try {
      const c = await this.connect();
      try {
        return await fn(c);
      } catch (e) {
        // The printer may drop an idle session just as we use it: open a new one, once.
        if (!repeatable || !c.isClosed || isRefusal(e)) throw e;
        dbg('sd', 'session was dropped, reconnecting once');
        if (this.client === c) this.client = null;
        return await fn(await this.connect());
      }
    } finally {
      this.busy--;
      if (!this.busy) {
        this.idleTimer = setTimeout(() => {
          const c = this.client;
          this.client = null;
          void c?.quit();
        }, this.idleMs);
      }
    }
  }
}

/** An answer from the printer (wrong code, no such file), as opposed to a lost connection. */
const isRefusal = (e: unknown) => e instanceof FtpError && e.code >= 400;

/** Message for an SD card error, in the app's words. */
export function sdErrorText(e: unknown): string {
  dbgError('sd', 'error shown to the user', e);
  if (e instanceof FtpError && e.code === 0 && /can.t reach|ECONNREFUSED|timed? ?out/i.test(e.message))
    return 'Couldn’t reach the SD card. Is the printer on and the card in?';
  if (e instanceof FtpError) {
    if (e.code === 530) return 'The printer refused the access code.';
    if (e.code === 550) return 'The printer couldn’t find or open that file.';
    if (e.code === 552 || e.code === 452) return 'The SD card is full.';
    if (e.code >= 400) return `The printer said no: ${e.message}`;
    return e.message.endsWith('.') ? e.message : `${e.message}.`;
  }
  const msg = e instanceof Error ? e.message : String(e);
  if (/broken pipe|connection reset|ECONNRESET|EPIPE|socket closed|software caused/i.test(msg))
    return 'The connection to the printer broke off. Try again.';
  if (/can.t reach|refused|ECONNREFUSED|timed? ?out/i.test(msg))
    return 'Couldn’t reach the SD card. Is the printer on and the card in?';
  return msg || 'Something went wrong with the SD card.';
}

// ---------------------------------------------------------------------------
// Paths and file kinds

export function joinPath(dir: string, name: string): string {
  return (dir.endsWith('/') ? dir : dir + '/') + name;
}

export function parentOf(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  const i = trimmed.lastIndexOf('/');
  return i <= 0 ? '/' : trimmed.slice(0, i);
}

export function baseName(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  return trimmed.slice(trimmed.lastIndexOf('/') + 1) || '/';
}

/** Folders A–Z first, then files newest first. */
export function sortEntries(entries: FtpEntry[]): FtpEntry[] {
  return [...entries].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    if (a.isDir) return a.name.localeCompare(b.name);
    const ta = a.modified?.getTime() ?? 0;
    const tb = b.modified?.getTime() ?? 0;
    return tb - ta || a.name.localeCompare(b.name);
  });
}

export type FileKind = 'folder' | 'video' | 'image' | 'model' | 'archive' | 'text' | 'other';

const KINDS: [RegExp, FileKind, string][] = [
  [/\.mp4$/i, 'video', 'video/mp4'],
  [/\.avi$/i, 'video', 'video/x-msvideo'],
  [/\.mov$/i, 'video', 'video/quicktime'],
  [/\.jpe?g$/i, 'image', 'image/jpeg'],
  [/\.png$/i, 'image', 'image/png'],
  [/\.3mf$/i, 'model', 'model/3mf'],
  [/\.gcode$/i, 'model', 'text/x-gcode'],
  [/\.stl$/i, 'model', 'model/stl'],
  [/\.zip$/i, 'archive', 'application/zip'],
  [/\.(txt|log|json|ini|cfg)$/i, 'text', 'text/plain'],
];

export function kindOf(e: Pick<FtpEntry, 'name' | 'isDir'>): FileKind {
  if (e.isDir) return 'folder';
  return KINDS.find(([re]) => re.test(e.name))?.[1] ?? 'other';
}

export function mimeOf(name: string): string {
  return KINDS.find(([re]) => re.test(name))?.[2] ?? 'application/octet-stream';
}

// ---------------------------------------------------------------------------
// Demo card

const MB = 1024 * 1024;
const daysAgo = (d: number, h = 12, m = 0) => {
  const t = new Date();
  t.setDate(t.getDate() - d);
  t.setHours(h, m, 0, 0);
  return t;
};
const file = (name: string, size: number, modified: Date): FtpEntry => ({ name, isDir: false, size, modified });
const dir = (name: string, modified: Date): FtpEntry => ({ name, isDir: true, size: 0, modified });

function demoTree(): Map<string, FtpEntry[]> {
  return new Map([
    [
      '/',
      [
        dir('cache', daysAgo(0, 9, 12)),
        dir('timelapse', daysAgo(0, 9, 14)),
        file('Cable clip v3 (x12).gcode.3mf', 3.4 * MB, daysAgo(0, 9, 12)),
        file('Spool holder.gcode.3mf', 7.9 * MB, daysAgo(2, 18, 40)),
        file('Calibration cube.gcode.3mf', 0.8 * MB, daysAgo(9, 20, 5)),
      ],
    ],
    ['/cache', [file('plate_1.gcode', 12.6 * MB, daysAgo(0, 9, 12)), file('plate_1.png', 0.2 * MB, daysAgo(0, 9, 12))]],
    [
      '/timelapse',
      [
        dir('thumbnail', daysAgo(0, 9, 14)),
        file('video_2026-11-27_18-42-10.mp4', 38.2 * MB, daysAgo(1, 21, 3)),
        file('video_2026-11-25_08-15-44.mp4', 61.5 * MB, daysAgo(3, 11, 30)),
      ],
    ],
    [
      '/timelapse/thumbnail',
      [
        file('video_2026-11-27_18-42-10.jpg', 0.1 * MB, daysAgo(1, 21, 3)),
        file('video_2026-11-25_08-15-44.jpg', 0.1 * MB, daysAgo(3, 11, 30)),
      ],
    ],
  ]);
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A pretend card for the demo printer: browsing, progress and deleting work, no bytes move. */
export class DemoSdCard implements SdCard {
  readonly demo = true;

  subscribeStatus(listener: (status: string | null) => void) {
    listener(null);
    return () => {};
  }
  private tree = demoTree();
  private stopped = 0;

  async list(path: string) {
    await wait(350);
    const entries = this.tree.get(path.replace(/\/+$/, '') || '/');
    if (!entries) throw new FtpError('No such folder', 550);
    return entries.map((e) => ({ ...e, size: Math.round(e.size) }));
  }

  async download(path: string, _sink: Sink, onProgress?: (bytes: number) => void) {
    const entry = this.find(path);
    if (!entry) throw new FtpError('No such file', 550);
    const size = Math.round(entry.size);
    await this.pretend(size, onProgress);
    return size;
  }

  async upload(path: string, source: Source, onProgress?: (bytes: number) => void) {
    let total = 0;
    const run = this.stopped;
    for (;;) {
      const chunk = await source();
      if (!chunk) break;
      if (run !== this.stopped) throw new FtpError('Cancelled');
      total += chunk.length;
      onProgress?.(total);
      await wait(15);
    }
    const parent = parentOf(path);
    const list = this.tree.get(parent) ?? [];
    const name = baseName(path);
    this.tree.set(parent, [...list.filter((e) => e.name !== name), file(name, total, new Date())]);
    return total;
  }

  async delete(path: string) {
    await wait(250);
    const parent = parentOf(path);
    const name = baseName(path);
    const list = this.tree.get(parent);
    if (!list?.some((e) => e.name === name && !e.isDir)) throw new FtpError('No such file', 550);
    this.tree.set(
      parent,
      list.filter((e) => e.name !== name),
    );
  }

  async freeSpace() {
    await wait(150);
    return 23.4 * 1024 * MB;
  }

  cancel() {
    this.stopped++;
  }

  private find(path: string) {
    return this.tree.get(parentOf(path))?.find((e) => e.name === baseName(path));
  }

  /** About two seconds of progress, whatever the size. */
  private async pretend(size: number, onProgress?: (bytes: number) => void) {
    const run = this.stopped;
    const steps = 20;
    for (let i = 1; i <= steps; i++) {
      await wait(100);
      if (run !== this.stopped) throw new FtpError('Cancelled');
      onProgress?.(Math.round((size * i) / steps));
    }
  }
}
