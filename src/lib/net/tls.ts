/**
 * Native TLS sockets via react-native-tcp-socket.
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

export interface LocalServer {
  port: number;
  close(): void;
}

/**
 * Starts a localhost TCP server; every client connection is piped to a TLS
 * connection to host:port. Lets the video player speak plain rtsp:// while we
 * handle the printer's self-signed rtsps:// for it.
 */
export function startTlsPipe(host: string, port: number): Promise<LocalServer> {
  return new Promise((resolve, reject) => {
    const conns = new Set<{ destroy(): unknown }>();
    const server = TcpSocket.createServer((client) => {
      conns.add(client);
      const pending: Uint8Array[] = [];
      let upstream: ByteStream | null = null;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        conns.delete(client);
        try {
          client.destroy();
        } catch {
          // ignore
        }
        upstream?.destroy();
      };
      client.on('data', (d: Uint8Array | string) => {
        if (typeof d === 'string') return;
        if (upstream) upstream.write(d);
        else pending.push(d);
      });
      client.on('error', finish);
      client.on('close', finish);
      openTls(host, port, 6000).then(
        (s) => {
          if (done) {
            s.destroy();
            return;
          }
          upstream = s;
          s.onData((d) => client.write(d));
          s.onClose(finish);
          pending.forEach((d) => s.write(d));
          pending.length = 0;
        },
        () => finish(),
      );
    });
    server.on('error', (e: Error) => reject(e));
    server.listen({ port: 0, host: '127.0.0.1' }, () => {
      const addr = server.address();
      if (!addr) {
        reject(new Error('Local camera relay failed to start'));
        return;
      }
      resolve({
        port: addr.port,
        close: () => {
          conns.forEach((c) => {
            try {
              c.destroy();
            } catch {
              // ignore
            }
          });
          conns.clear();
          try {
            server.close();
          } catch {
            // ignore
          }
        },
      });
    });
  });
}
