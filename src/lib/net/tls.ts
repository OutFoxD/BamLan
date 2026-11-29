/**
 * Native TCP/TLS sockets via react-native-tcp-socket.
 * Bambu printers use a self-signed certificate, so we skip verification.
 * (Web uses tls.web.ts, which has no raw sockets.)
 */
import TcpSocket from 'react-native-tcp-socket';
import { dbg, describeError } from '../debug';
import type { ByteStream, TlsOptions } from './bytes';

type AnySocket = {
  on(event: string, cb: (...args: any[]) => void): unknown;
  write(data: Uint8Array, encoding?: undefined, cb?: (err?: Error) => void): unknown;
  end(): unknown;
  destroy(): unknown;
};

function wrap(sock: AnySocket): ByteStream {
  let closed = false;
  let closeErr: Error | undefined;
  const closeCbs: ((err?: Error) => void)[] = [];
  const dataCbs: ((d: Uint8Array) => void)[] = [];
  // Native sockets emit data whether or not anyone listens yet; keep it until someone does.
  let early: Uint8Array[] | null = [];
  let lastWrite: Promise<void> = Promise.resolve();
  const fireClose = (err?: Error) => {
    if (closed) return;
    closed = true;
    closeErr = err;
    // Hand over buffered data first, so a short transfer isn't lost.
    if (early?.length && dataCbs.length) early.forEach((d) => dataCbs.forEach((cb) => cb(d)));
    closeCbs.forEach((cb) => cb(err));
  };
  sock.on('error', (e: Error) => fireClose(e instanceof Error ? e : new Error(String(e))));
  sock.on('close', () => fireClose());
  sock.on('data', (d: Uint8Array | string) => {
    const bytes = typeof d === 'string' ? new Uint8Array(0) : d;
    if (early) early.push(bytes);
    else dataCbs.forEach((cb) => cb(bytes));
  });
  const writeAsync = (d: Uint8Array) => {
    if (closed) return Promise.reject(new Error('Connection closed'));
    const p = new Promise<void>((resolve, reject) => {
      try {
        sock.write(d, undefined, (err) => (err ? reject(err) : resolve()));
      } catch (e) {
        reject(e);
      }
    });
    lastWrite = p.catch(() => {});
    return p;
  };
  return {
    write: (d) => {
      if (!closed) void writeAsync(d).catch(() => {});
    },
    writeAsync,
    end: async () => {
      await lastWrite;
      if (!closed) sock.end();
    },
    destroy: () => {
      try {
        sock.destroy();
      } finally {
        fireClose();
      }
    },
    onData: (cb) => {
      dataCbs.push(cb);
      if (early) {
        const pending = early;
        early = null;
        pending.forEach((d) => cb(d));
      }
    },
    onClose: (cb) => {
      // Late subscribers still hear about a close that already happened.
      if (closed) setTimeout(() => cb(closeErr), 0);
      else closeCbs.push(cb);
    },
  };
}

export function openTls(host: string, port: number, timeoutMs: number, opts: TlsOptions = {}): Promise<ByteStream> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const t0 = Date.now();
    dbg('tls', `connect ${host}:${port}${opts.sessionPort ? ` (session key :${opts.sessionPort})` : ''}${opts.maxTls12 ? ' TLS1.2' : ''}${opts.expectResume ? ' expecting session reuse' : ''}${opts.sessionGroup ? ` [${opts.sessionGroup}${opts.sessionGroupNew ? ', new' : ''}]` : ''}`);
    const options = {
      host,
      port,
      connectTimeout: timeoutMs,
      rejectUnauthorized: false,
      // Read by our patch of react-native-tcp-socket (patches/), see TlsOptions.
      ...(opts.sessionPort ? { sessionPort: opts.sessionPort, sessionHost: opts.sessionHost ?? host } : {}),
      ...(opts.maxTls12 ? { maxTls12: true } : {}),
      ...(opts.expectResume ? { expectResume: true } : {}),
      ...(opts.sessionGroup ? { sessionGroup: opts.sessionGroup, sessionGroupNew: !!opts.sessionGroupNew } : {}),
    } as any;
    const sock = TcpSocket.connectTLS(options, () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      dbg('tls', `handshake done ${host}:${port} in ${Date.now() - t0} ms`);
      resolve(wrap(sock as unknown as AnySocket));
    });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      dbg('tls', `timeout ${host}:${port} after ${Date.now() - t0} ms (no TLS handshake)`);
      try {
        sock.destroy();
      } catch {
        // ignore
      }
      reject(new Error(`Can't reach ${host}:${port}`));
    }, timeoutMs + 1000);
    sock.on('error', (e: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      dbg('tls', `error ${host}:${port} after ${Date.now() - t0} ms: ${describeError(e)}`);
      reject(e);
    });
  });
}

/** Plain TCP (for rtsp:// custom camera URLs). */
export function openTcp(host: string, port: number, timeoutMs: number): Promise<ByteStream> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const t0 = Date.now();
    dbg('tcp', `connect ${host}:${port}`);
    const sock = TcpSocket.createConnection({ host, port, connectTimeout: timeoutMs } as any, () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      dbg('tcp', `connected ${host}:${port} in ${Date.now() - t0} ms`);
      resolve(wrap(sock as unknown as AnySocket));
    });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        sock.destroy();
      } catch {
        // ignore
      }
      reject(new Error(`Can't reach ${host}:${port}`));
    }, timeoutMs + 1000);
    sock.on('error', (e: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      dbg('tcp', `error ${host}:${port}: ${describeError(e)}`);
      reject(e);
    });
  });
}

/**
 * FTPS on the printer's SD card: control and data connections share one TLS session.
 * Each login gets its own TLS session cache ("group"), shared only with its own data
 * connections: Android offers the oldest cached session for a host, and the printer only
 * knows the session of the current login.
 */
const ftpsGroups = new WeakMap<ByteStream, { group: string; port: number }>();
let ftpsGroupSeq = 0;

export const ftpsOpeners = {
  openControl: async (host: string, port: number, timeoutMs: number) => {
    const group = `ftps-${++ftpsGroupSeq}`;
    const s = await openTls(host, port, timeoutMs, { sessionPort: port, maxTls12: true, sessionGroup: group, sessionGroupNew: true });
    ftpsGroups.set(s, { group, port });
    return s;
  },
  openData: (host: string, port: number, tls: boolean, timeoutMs: number, control?: ByteStream) => {
    if (!tls) return openTcp(host, port, timeoutMs);
    const g = control ? ftpsGroups.get(control) : undefined;
    return openTls(host, port, timeoutMs, {
      sessionPort: g?.port ?? 990,
      sessionHost: host,
      maxTls12: true,
      expectResume: true,
      ...(g ? { sessionGroup: g.group } : {}),
    });
  },
};
