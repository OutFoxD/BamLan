/**
 * The BamLan helper (bridge/bamlan-bridge.cjs), for the browser version: browsers can't open
 * the printers' TLS connections or hear their UDP announcements, so the page asks the
 * helper over a WebSocket and it does the networking. Finds the helper (this page's own
 * server when the helper serves the app, else the saved address, 127.0.0.1:7373 by
 * default), and turns a relayed connection into the ByteStream the printer code uses.
 * Pure TS over the WebSocket global: runs in browsers and in Node 22 (`npm run test:bridge`).
 */
import { dbg } from '../debug';
import type { ByteStream } from './bytes';

export const DEFAULT_HELPER = '127.0.0.1:7373';
// Every release is a prerelease, which /releases/latest skips.
export const HELPER_DOWNLOADS = 'https://github.com/OutFoxD/BamLan/releases';
const KEY = 'bamlan.helper.v1';
const PROTOCOL = 1;

export interface HelperInfo {
  version: string;
  name: string;
  /** The helper also serves the app. */
  web: boolean;
}

export interface HelperState {
  status: 'unknown' | 'looking' | 'found' | 'missing';
  /** host:port of the helper (found or to try). */
  address: string;
  info?: HelperInfo;
  error?: string;
}

const store = (() => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
})();

let state: HelperState = { status: 'unknown', address: store?.getItem(KEY) || DEFAULT_HELPER };
const listeners = new Set<(s: HelperState) => void>();
const set = (s: Partial<HelperState>) => {
  state = { ...state, ...s };
  listeners.forEach((l) => l(state));
};

export const helperState = () => state;
export function subscribeHelper(fn: (s: HelperState) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

const wsScheme = () => (typeof location !== 'undefined' && location.protocol === 'https:' && !isLocal(state.address) ? 'wss' : 'ws');

function isLocal(address: string) {
  const host = address.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return (
    host === 'localhost' ||
    /^127\./.test(host) ||
    host === '::1' ||
    /^(10|192\.168|169\.254)\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /\.local$/.test(host)
  );
}

const urlFor = (address: string, query: string) => `${wsScheme()}://${address}/bridge?${query}`;

/** Asks one address whether a helper runs there. */
function probe(address: string, timeoutMs: number): Promise<HelperInfo> {
  return new Promise((resolve, reject) => {
    let ws: WebSocket;
    try {
      ws = new WebSocket(urlFor(address, 'op=info'));
    } catch (e) {
      return reject(e instanceof Error ? e : new Error(String(e)));
    }
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('no answer'));
    }, timeoutMs);
    ws.onmessage = (e) => {
      clearTimeout(timer);
      try {
        const m = JSON.parse(String(e.data));
        if (m.app !== 'bamlan-bridge') throw new Error('not the BamLan helper');
        if (m.protocol > PROTOCOL) dbg('helper', `helper ${m.version} is newer than this page; reload if something fails`);
        resolve({ version: String(m.version), name: String(m.name ?? ''), web: !!m.web });
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
      ws.close();
    };
    ws.onerror = () => {
      clearTimeout(timer);
      reject(new Error('not running'));
    };
  });
}

let looking: Promise<HelperState> | null = null;

/**
 * Looks for the helper: this page's own server first (when the helper serves the app),
 * then the saved address.
 */
export function findHelper(): Promise<HelperState> {
  if (looking) return looking;
  looking = (async () => {
    set({ status: 'looking', error: undefined });
    const candidates: string[] = [];
    if (typeof location !== 'undefined' && location.protocol === 'http:' && location.host) candidates.push(location.host);
    if (!candidates.includes(state.address)) candidates.push(state.address);
    let lastError = '';
    for (const address of candidates) {
      try {
        const info = await probe(address, 2500);
        dbg('helper', `found the BamLan helper ${info.version} at ${address}${info.name ? ` (${info.name})` : ''}`);
        set({ status: 'found', address, info, error: undefined });
        return state;
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
      }
    }
    dbg('helper', `no BamLan helper at ${candidates.join(', ')} (${lastError})`);
    set({ status: 'missing', info: undefined, error: lastError });
    return state;
  })().finally(() => {
    looking = null;
  });
  return looking;
}

/** Saves another helper address (e.g. a Raspberry Pi: 192.168.1.20:7373) and tries it. */
export function setHelperAddress(address: string): Promise<HelperState> {
  const a = address.trim().replace(/^(wss?|https?):\/\//, '').replace(/\/.*$/, '') || DEFAULT_HELPER;
  const withPort = /:\d+$/.test(a) || /^\[.*\]:\d+$/.test(a) ? a : `${a}:7373`;
  try {
    if (withPort === DEFAULT_HELPER) store?.removeItem(KEY);
    else store?.setItem(KEY, withPort);
  } catch {
    // private mode
  }
  set({ address: withPort, status: 'unknown', info: undefined });
  return findHelper();
}

// ---------------------------------------------------------------------------

export interface RelayTarget {
  host: string;
  port: number;
  tls: boolean;
  timeoutMs: number;
  /** FTPS: TLS session group (a login and its data connections). */
  group?: string;
  groupNew?: boolean;
  maxTls12?: boolean;
  expectResume?: boolean;
}

const HIGH_WATER = 1024 * 1024;

/** A TCP/TLS connection to a printer, relayed by the helper. */
export function openViaHelper(t: RelayTarget): Promise<ByteStream> {
  const q = new URLSearchParams({ op: 'tcp', host: t.host, port: String(t.port), tls: t.tls ? '1' : '0', timeout: String(t.timeoutMs) });
  if (t.group) q.set('group', t.group);
  if (t.groupNew) q.set('new', '1');
  if (t.maxTls12) q.set('tls12', '1');
  const address = state.address;
  const tag = t.tls ? 'tls' : 'tcp';
  const t0 = Date.now();
  dbg(tag, `connect ${t.host}:${t.port} via the helper at ${address}${t.group ? ` [${t.group}${t.groupNew ? ', new' : ''}]` : ''}`);
  return new Promise((resolve, reject) => {
    let ws: WebSocket;
    try {
      ws = new WebSocket(urlFor(address, q.toString()));
    } catch {
      return reject(new Error(`Can't reach the BamLan helper at ${address}`));
    }
    ws.binaryType = 'arraybuffer';
    let opened = false;
    let settled = false;
    let closed = false;
    let closeErr: Error | undefined;
    const dataCbs: ((d: Uint8Array) => void)[] = [];
    const closeCbs: ((err?: Error) => void)[] = [];
    let early: Uint8Array[] | null = [];
    const fireClose = (err?: Error) => {
      if (closed) return;
      closed = true;
      closeErr = err;
      if (early?.length && dataCbs.length) early.forEach((d) => dataCbs.forEach((cb) => cb(d)));
      closeCbs.forEach((cb) => cb(err));
    };
    const fail = (message: string) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        dbg(tag, `error ${t.host}:${t.port} after ${Date.now() - t0} ms: ${message}`);
        reject(new Error(message));
      } else fireClose(new Error(message));
      try {
        ws.close();
      } catch {
        // closed
      }
    };
    const timer = setTimeout(() => fail(`Can't reach ${t.host}:${t.port}`), t.timeoutMs + 3000);

    const waitBuffered = () =>
      new Promise<void>((res, rej) => {
        const check = () => {
          if (closed) return rej(new Error('Connection closed'));
          if (ws.bufferedAmount < HIGH_WATER) return res();
          setTimeout(check, 15);
        };
        check();
      });

    const stream: ByteStream = {
      write: (d) => {
        if (!closed && ws.readyState === 1) ws.send(d);
      },
      writeAsync: async (d) => {
        if (closed) throw new Error('Connection closed');
        ws.send(d);
        await waitBuffered();
      },
      end: async () => {
        if (closed) return;
        await waitBuffered().catch(() => {});
        if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'end' }));
      },
      destroy: () => {
        try {
          ws.close();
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
        if (closed) setTimeout(() => cb(closeErr), 0);
        else closeCbs.push(cb);
      },
    };

    ws.onmessage = (e) => {
      if (typeof e.data !== 'string') {
        const bytes = new Uint8Array(e.data as ArrayBuffer);
        if (early) early.push(bytes);
        else dataCbs.forEach((cb) => cb(bytes));
        return;
      }
      let m: { t: string; message?: string; reused?: boolean };
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.t === 'open') {
        opened = true;
        settled = true;
        clearTimeout(timer);
        dbg(tag, `${t.tls ? 'handshake done' : 'connected'} ${t.host}:${t.port} in ${Date.now() - t0} ms${m.reused ? ', session resumed' : ''}`);
        if (t.expectResume && !m.reused) dbg(tag, `${t.host}:${t.port}: the TLS session was not resumed`);
        resolve(stream);
      } else if (m.t === 'error') fail(m.message ?? 'The connection failed');
      else if (m.t === 'closed') fireClose();
    };
    ws.onerror = () => {
      if (!opened) fail(`The BamLan helper isn't running at ${address}`);
    };
    ws.onclose = (e) => {
      if (!settled) fail(e.code === 1006 ? `The BamLan helper isn't running at ${address}` : `The helper closed the connection (${e.code})`);
      else fireClose();
    };
  });
}

/** WebSocket URL of the helper's UDP relay for this port. */
export const udpUrl = (port: number) => urlFor(state.address, `op=udp&port=${port}`);
