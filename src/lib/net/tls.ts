/**
 * Native TCP/TLS sockets via react-native-tcp-socket.
 * Bambu printers use a self-signed certificate, so we skip verification.
 * (Web uses tls.web.ts, which has no raw sockets.)
 */
import TcpSocket from 'react-native-tcp-socket';
import type { ByteStream } from './bytes';

type AnySocket = {
  on(event: string, cb: (...args: any[]) => void): unknown;
  write(data: Uint8Array): unknown;
  destroy(): unknown;
};

function wrap(sock: AnySocket): ByteStream {
  let closed = false;
  const closeCbs: ((err?: Error) => void)[] = [];
  const fireClose = (err?: Error) => {
    if (closed) return;
    closed = true;
    closeCbs.forEach((cb) => cb(err));
  };
  sock.on('error', (e: Error) => fireClose(e instanceof Error ? e : new Error(String(e))));
  sock.on('close', () => fireClose());
  return {
    write: (d) => {
      if (!closed) sock.write(d);
    },
    destroy: () => {
      try {
        sock.destroy();
      } finally {
        fireClose();
      }
    },
    onData: (cb) => sock.on('data', (d: Uint8Array | string) => cb(typeof d === 'string' ? new Uint8Array(0) : d)),
    onClose: (cb) => closeCbs.push(cb),
  };
}

export function openTls(host: string, port: number, timeoutMs: number): Promise<ByteStream> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const options = {
      host,
      port,
      connectTimeout: timeoutMs,
      rejectUnauthorized: false,
    } as any;
    const sock = TcpSocket.connectTLS(options, () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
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
      reject(e);
    });
  });
}

/** Plain TCP (for rtsp:// custom camera URLs). */
export function openTcp(host: string, port: number, timeoutMs: number): Promise<ByteStream> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const sock = TcpSocket.createConnection({ host, port, connectTimeout: timeoutMs } as any, () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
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
      reject(e);
    });
  });
}
