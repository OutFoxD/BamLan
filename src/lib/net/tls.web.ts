import type { ByteStream } from './bytes';

// Browsers have no raw TCP/TLS sockets. The web build only runs the demo printer.
export function openTls(_host: string, _port: number, _timeoutMs: number): Promise<ByteStream> {
  return Promise.reject(new Error('Direct printer connections need the Android/iOS app'));
}

export interface LocalServer {
  port: number;
  close(): void;
}

export function startTlsPipe(_host: string, _port: number): Promise<LocalServer> {
  return Promise.reject(new Error('Not available on web'));
}
