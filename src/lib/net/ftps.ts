/**
 * Minimal implicit-FTPS client for the printer's SD card (port 990, user
 * bblp, password = access code).
 *
 * Bambu printers differ in how they want the data connection:
 *  - X1 / P1 / H2 (vsftpd): TLS, and the session must be resumed from the
 *    control connection ("session reuse required"). The opener takes care of
 *    that (see tls.ts and patches/react-native-tcp-socket).
 *  - A1 / A1 mini: TLS on the data connection stalls. Plain data works, with
 *    or without PROT P depending on the firmware.
 * `FtpsClient.open` tries the modes in order and remembers what worked.
 *
 * Transfers open the data connection, then send the command, and only then
 * wait for the data connection: the server only starts its side of the TLS
 * handshake once it has the command.
 */
import { dbg, describeError } from '../debug';
import { ByteStream, concat, utf8Decode, utf8Encode } from './bytes';

export type DataMode = 'tls' | 'plain' | 'clear';

/** Opens a data connection; with `tls`, resuming the control connection's TLS session. */
export type DataOpener = (
  host: string,
  port: number,
  tls: boolean,
  timeoutMs: number,
  /** The control connection, whose TLS session a `tls` data connection resumes. */
  control: ByteStream,
) => Promise<ByteStream>;
export type ControlOpener = (host: string, port: number, timeoutMs: number) => Promise<ByteStream>;

export interface FtpsConfig {
  host: string;
  password: string;
  user?: string;
  port?: number;
  openControl: ControlOpener;
  openData: DataOpener;
  timeoutMs?: number;
}

export interface FtpEntry {
  name: string;
  isDir: boolean;
  size: number;
  modified: Date | null;
}

export class FtpError extends Error {
  constructor(
    message: string,
    readonly code: number = 0,
  ) {
    super(message);
  }
}

interface Reply {
  code: number;
  text: string;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Parses one line of a Unix-style LIST reply, as Bambu printers send it. */
export function parseListLine(line: string, now = new Date()): FtpEntry | null {
  const parts = line.trim().split(/\s+/);
  if (parts.length < 9 || !/^[-dl]/.test(parts[0])) return null;
  // The name is everything after the 8th field, spaces included.
  const exactName = sliceAfterFields(line.trim(), 8) ?? parts.slice(8).join(' ');
  if (exactName === '.' || exactName === '..') return null;
  const isDir = parts[0][0] === 'd';
  const size = Number(parts[4]) || 0;
  const month = MONTHS.indexOf(parts[5].toLowerCase());
  const day = Number(parts[6]);
  let modified: Date | null = null;
  if (month >= 0 && day) {
    if (/^\d{4}$/.test(parts[7])) modified = new Date(Number(parts[7]), month, day);
    else if (/^\d{1,2}:\d{2}$/.test(parts[7])) {
      const [h, m] = parts[7].split(':').map(Number);
      // "Nov 28 12:34" means within the last six months: this year, or last year if that's in the future.
      let d = new Date(now.getFullYear(), month, day, h, m);
      if (d.getTime() - now.getTime() > 2 * 86400_000) d = new Date(now.getFullYear() - 1, month, day, h, m);
      modified = d;
    }
  }
  return { name: exactName.replace(/ -> .*$/, ''), isDir, size, modified };
}

function sliceAfterFields(line: string, n: number): string | null {
  const re = /\S+\s+/g;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    const m = re.exec(line);
    if (!m) return null;
    idx = re.lastIndex;
  }
  return line.slice(idx);
}

export class FtpsClient {
  private buf: Uint8Array = new Uint8Array(0);
  private waiters: ((r: Reply | Error) => void)[] = [];
  private pending: (Reply | Error)[] = [];
  private closed = false;
  private queue: Promise<unknown> = Promise.resolve();
  /** The root listing made while probing data modes, handed out once to the next list('/'). */
  private probe: FtpEntry[] | null = null;
  private activeData: ByteStream | null = null;
  readonly mode: DataMode;

  private constructor(
    private control: ByteStream,
    private cfg: FtpsConfig,
    mode: DataMode,
  ) {
    this.mode = mode;
    control.onData((chunk) => this.onControlData(chunk));
    control.onClose((err) => {
      dbg('ftps', `control closed${err ? `: ${describeError(err)}` : ''}`);
      this.closed = true;
      this.deliver(err ?? new FtpError('The printer closed the connection'));
    });
  }

  /**
   * Connects and logs in, trying each data mode in turn until a directory
   * listing works. Pass `modes` with the remembered mode first. While more modes
   * are left to try, a silent data connection gives up after PROBE_MS.
   * `onStep` gets a short line for the screen at each step.
   */
  static async open(cfg: FtpsConfig, modes: DataMode[], onStep?: (text: string) => void): Promise<FtpsClient> {
    const attempts: { mode: DataMode; err: Error }[] = [];
    dbg('ftps', `open ${cfg.host}:${cfg.port ?? 990}, modes ${modes.join(' > ')}`);
    for (const [i, mode] of modes.entries()) {
      let client: FtpsClient | null = null;
      const t0 = Date.now();
      const last = i === modes.length - 1;
      try {
        dbg('ftps', `trying mode ${mode}`);
        onStep?.(i === 0 ? 'Connecting to the printer…' : `Trying another way in (${i + 1} of ${modes.length})…`);
        client = await FtpsClient.connect(cfg, mode, () => onStep?.('Logging in…'));
        onStep?.('Reading the card…');
        const top = await client.list('/', last ? undefined : Math.min(PROBE_MS, cfg.timeoutMs ?? 10000));
        client.probe = top;
        dbg('ftps', `mode ${mode} works (${Date.now() - t0} ms)`);
        return client;
      } catch (e) {
        dbg('ftps', `mode ${mode} failed after ${Date.now() - t0} ms: ${describeError(e)}`);
        client?.close();
        // Wrong password or similar: other modes won't help.
        if (e instanceof FtpError && e.code === 530) throw e;
        attempts.push({ mode, err: e instanceof Error ? e : new Error(String(e)) });
      }
    }
    if (!attempts.length) throw new FtpError('Could not open the SD card');
    // The first mode is the one the model should use, so its error is the one that matters;
    // the fallbacks' errors (usually "must be encrypted") only hide it. List them all.
    const [first, ...rest] = attempts;
    const same = rest.every((a) => a.err.message === first.err.message);
    const detail = [first, ...rest].map((a) => `${a.mode}: ${a.err.message}`).join(' | ');
    throw new FtpError(same ? first.err.message : detail, first.err instanceof FtpError ? first.err.code : 0);
  }

  static async connect(cfg: FtpsConfig, mode: DataMode, onLogin?: () => void): Promise<FtpsClient> {
    const timeout = cfg.timeoutMs ?? 10000;
    const control = await cfg.openControl(cfg.host, cfg.port ?? 990, timeout);
    dbg('ftps', 'control connection open');
    onLogin?.();
    const c = new FtpsClient(control, cfg, mode);
    try {
      const hello = await c.read();
      if (hello.code !== 220) throw new FtpError(`Unexpected greeting: ${hello.text}`, hello.code);
      const u = await c.cmd(`USER ${cfg.user ?? 'bblp'}`);
      if (u.code === 331) {
        const p = await c.cmd(`PASS ${cfg.password}`);
        if (p.code !== 230) throw new FtpError('The printer refused the access code', 530);
      } else if (u.code !== 230) throw new FtpError(u.text, u.code);
      await c.expect('TYPE I', 200);
      await c.expect('PBSZ 0', 200);
      await c.expect(mode === 'clear' ? 'PROT C' : 'PROT P', 200);
      return c;
    } catch (e) {
      c.close();
      throw e;
    }
  }

  // ------------------------------------------------------------------ public

  /** Lists a folder. `idleMs` overrides how long a silent data connection may take. */
  list(path: string, idleMs?: number): Promise<FtpEntry[]> {
    const probe = this.probe;
    this.probe = null;
    if (probe && (path === '/' || path === '')) return Promise.resolve(probe);
    return this.serial(async () => {
      await this.expectRaw(`CWD ${path}`, 250);
      const chunks: Uint8Array[] = [];
      await this.transfer(
        'LIST',
        async (data) => {
          await this.pump(
            data,
            (c) => {
              chunks.push(c);
            },
            idleMs,
          );
        },
        idleMs,
      );
      const now = new Date();
      return utf8Decode(chunks.reduce((a, b) => concat(a, b), new Uint8Array(0)))
        .split(/\r?\n/)
        .map((l) => parseListLine(l, now))
        .filter((e): e is FtpEntry => !!e);
    });
  }

  /** Streams a file to `sink`. Resolves with the byte count once the printer confirms. */
  download(path: string, sink: (chunk: Uint8Array) => Promise<void> | void, onProgress?: (bytes: number) => void) {
    this.probe = null;
    return this.serial(async () => {
      let total = 0;
      let chain: Promise<void> = Promise.resolve();
      await this.transfer(`RETR ${path}`, async (data) => {
        await this.pump(data, (c) => {
          total += c.length;
          chain = chain.then(() => sink(c));
          onProgress?.(total);
        });
      });
      await chain;
      return total;
    });
  }

  /**
   * Uploads from `source`, which returns the next chunk or null at the end.
   * Resolves with the byte count once the printer confirms.
   */
  upload(path: string, source: () => Promise<Uint8Array | null>, onProgress?: (bytes: number) => void) {
    this.probe = null;
    return this.serial(async () => {
      let total = 0;
      await this.transfer(`STOR ${path}`, async (data) => {
        const closedEarly = new Promise<never>((_, reject) =>
          data.onClose((err) => reject(err ?? new FtpError('The printer closed the upload'))),
        );
        closedEarly.catch(() => {});
        let previous: Promise<void> = Promise.resolve();
        for (;;) {
          const chunk = await source();
          if (!chunk) break;
          // Keep at most two chunks in flight.
          const written = data.writeAsync ? data.writeAsync(chunk) : (data.write(chunk), Promise.resolve());
          await this.within(Promise.race([previous, closedEarly]), 'The upload');
          previous = written;
          total += chunk.length;
          onProgress?.(total);
        }
        await this.within(Promise.race([previous, closedEarly]), 'The upload');
        await this.within(data.end ? data.end() : Promise.resolve(data.destroy()), 'The upload');
      });
      return total;
    });
  }

  delete(path: string) {
    this.probe = null;
    return this.serial(() => this.expectRaw(`DELE ${path}`, 250));
  }

  /** Free space in bytes, if the printer answers AVBL. */
  freeSpace(): Promise<number | null> {
    return this.serial(async () => {
      try {
        const r = await this.cmd('AVBL');
        return r.code === 213 ? Number(r.text.replace(/^\D*/, '').split(/\s/)[0]) || null : null;
      } catch {
        return null;
      }
    });
  }

  async quit() {
    if (this.closed) return;
    try {
      await this.serial(() => this.cmd('QUIT'));
    } catch {
      // closing anyway
    }
    this.close();
  }

  /** Drops the connection; a running transfer fails. */
  close() {
    this.closed = true;
    this.activeData?.destroy();
    this.control.destroy();
  }

  get isClosed() {
    return this.closed;
  }

  // ------------------------------------------------------------------ transfers

  private async transfer(command: string, body: (data: ByteStream) => Promise<void>, idleMs?: number) {
    const timeout = idleMs ?? this.cfg.timeoutMs ?? 10000;
    const pasv = await this.cmd('PASV');
    if (pasv.code !== 227) throw new FtpError(pasv.text, pasv.code);
    const m = /(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/.exec(pasv.text);
    if (!m) throw new FtpError(`Bad PASV reply: ${pasv.text}`);
    const port = Number(m[5]) * 256 + Number(m[6]);
    dbg('ftps', `${command.split(' ')[0]}: data port ${port} (printer announced ${m.slice(1, 5).join('.')}), mode ${this.mode}`);
    const tData = Date.now();
    // Use the address we already talk to: printers can announce a different interface.
    const dataP = this.cfg.openData(this.cfg.host, port, this.mode === 'tls', timeout, this.control);
    dataP.then(
      () => dbg('ftps', `data connection up after ${Date.now() - tData} ms`),
      (e) => dbg('ftps', `data connection failed after ${Date.now() - tData} ms: ${describeError(e)}`),
    );
    const start = await this.cmd(command);
    if (start.code !== 150 && start.code !== 125) {
      void dataP.then((d) => d.destroy()).catch(() => {});
      throw new FtpError(start.text, start.code);
    }
    const data = await dataP;
    this.activeData = data;
    try {
      await body(data);
    } finally {
      this.activeData = null;
    }
    const done = await this.read((this.cfg.timeoutMs ?? 10000) * 6);
    dbg('ftps', `< ${done.code} ${done.text} (transfer took ${Date.now() - tData} ms)`);
    if (done.code !== 226 && done.code !== 250) throw new FtpError(done.text, done.code);
  }

  /** Feeds `onChunk` until the data connection closes; fails if nothing arrives for a while. */
  private pump(data: ByteStream, onChunk: (c: Uint8Array) => void, idleMs?: number) {
    const idle = idleMs ?? this.cfg.timeoutMs ?? 10000;
    return new Promise<void>((resolve, reject) => {
      let timer = setTimeout(stall, idle);
      function stall() {
        dbg('ftps', `transfer stalled: no data for ${idle} ms`);
        reject(new FtpError('The transfer stalled'));
        data.destroy();
      }
      data.onData((c) => {
        clearTimeout(timer);
        timer = setTimeout(stall, idle);
        if (c.length) onChunk(c);
      });
      data.onClose((err) => {
        clearTimeout(timer);
        if (err) reject(err);
        else resolve();
      });
    });
  }

  /** Rejects if `p` takes longer than the idle timeout. */
  private within<T>(p: Promise<T>, what: string): Promise<T> {
    const idle = this.cfg.timeoutMs ?? 10000;
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new FtpError(`${what} stalled`)), idle);
      p.then(
        (v) => {
          clearTimeout(t);
          resolve(v);
        },
        (e) => {
          clearTimeout(t);
          reject(e);
        },
      );
    });
  }

  // ------------------------------------------------------------------ control channel

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(() => {
      if (this.closed) throw new FtpError('Not connected');
      return fn();
    });
    this.queue = run.catch(() => {});
    return run;
  }

  private async expect(command: string, code: number) {
    const r = await this.cmd(command);
    if (r.code !== code) throw new FtpError(`${command.split(' ')[0]}: ${r.text}`, r.code);
    return r;
  }

  private async expectRaw(command: string, code: number) {
    await this.expect(command, code);
  }

  private async cmd(line: string): Promise<Reply> {
    if (this.closed) throw new FtpError('Not connected');
    dbg('ftps', `> ${line}`);
    this.control.write(utf8Encode(line + '\r\n'));
    const r = await this.read();
    dbg('ftps', `< ${r.code} ${r.text.replace(/\n/g, ' / ')}`);
    return r;
  }

  private read(timeoutMs = this.cfg.timeoutMs ?? 10000): Promise<Reply> {
    const ready = this.pending.shift();
    if (ready) return ready instanceof Error ? Promise.reject(ready) : Promise.resolve(ready);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = this.waiters.indexOf(done);
        if (i >= 0) this.waiters.splice(i, 1);
        dbg('ftps', `no reply within ${timeoutMs} ms, closing`);
        reject(new FtpError('The printer stopped answering'));
        this.close();
      }, timeoutMs);
      const done = (r: Reply | Error) => {
        clearTimeout(timer);
        if (r instanceof Error) reject(r);
        else resolve(r);
      };
      this.waiters.push(done);
    });
  }

  private deliver(r: Reply | Error) {
    const w = this.waiters.shift();
    if (w) w(r);
    else this.pending.push(r);
    // A closed connection fails everyone still waiting.
    if (r instanceof Error) {
      while (this.waiters.length) this.waiters.shift()!(r);
    }
  }

  private multi: { code: number; lines: string[] } | null = null;

  private onControlData(chunk: Uint8Array) {
    this.buf = concat(this.buf, chunk);
    for (;;) {
      const nl = this.buf.indexOf(10);
      if (nl < 0) break;
      const line = utf8Decode(this.buf, 0, nl).replace(/\r$/, '');
      this.buf = this.buf.slice(nl + 1);
      const m = /^(\d{3})([ -])(.*)$/.exec(line);
      if (this.multi) {
        this.multi.lines.push(line);
        if (m && Number(m[1]) === this.multi.code && m[2] === ' ') {
          this.deliver({ code: this.multi.code, text: this.multi.lines.join('\n') });
          this.multi = null;
        }
      } else if (m && m[2] === '-') {
        this.multi = { code: Number(m[1]), lines: [m[3]] };
      } else if (m) {
        this.deliver({ code: Number(m[1]), text: m[3] });
      }
    }
  }
}

/** How long a data connection may stay silent while other modes are left to try. */
export const PROBE_MS = 4000;

/**
 * Modes to try for a model, best first. After the model's own mode, `clear`
 * comes before `plain`: a printer that refuses it says so at once (522), while
 * a wrong `plain` only shows by going silent.
 */
export function dataModesFor(model: string | undefined): DataMode[] {
  if (model === 'A1' || model === 'A1MINI') return ['clear', 'plain', 'tls'];
  return ['tls', 'clear', 'plain'];
}
