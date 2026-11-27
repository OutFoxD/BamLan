/**
 * Listens for printer announcements and asks for them (M-SEARCH) every few
 * seconds. Socket-agnostic so it runs on react-native-udp and node:dgram alike.
 */
import { utf8Decode, utf8Encode } from '../net/bytes';
import { FoundPrinter, mSearch, parseAnnouncement, SSDP_GROUP } from './ssdp';

export interface DatagramSocket {
  bind(port: number, cb: () => void): void;
  setBroadcast(flag: boolean): void;
  addMembership(group: string): void;
  send(msg: Uint8Array, offset: number, length: number, port: number, address: string, cb?: (err?: Error) => void): void;
  on(event: 'message', cb: (msg: Uint8Array, rinfo: { address: string; port: number }) => void): unknown;
  on(event: 'error', cb: (err: Error) => void): unknown;
  close(): void;
}

export type SocketFactory = () => DatagramSocket;

export interface DiscoveryOptions {
  /** Printers announce to 2021 (broadcast + multicast). */
  listenPort: number;
  /** Where to send M-SEARCH. */
  searchTargets: { address: string; port: number }[];
  intervalMs: number;
  /** Forget printers not heard from for this long. */
  ttlMs: number;
}

export const DEFAULT_DISCOVERY: DiscoveryOptions = {
  listenPort: 2021,
  searchTargets: [
    { address: SSDP_GROUP, port: 1990 },
    { address: '255.255.255.255', port: 1990 },
  ],
  intervalMs: 5000,
  ttlMs: 60000,
};

export interface DiscoverySnapshot {
  running: boolean;
  found: FoundPrinter[];
  error: string | null;
}

export class Discovery {
  private socket: DatagramSocket | null = null;
  private timer?: ReturnType<typeof setInterval>;
  private found = new Map<string, FoundPrinter>();
  private listeners = new Set<() => void>();
  private users = 0;
  private snap: DiscoverySnapshot = { running: false, found: [], error: null };

  constructor(
    private factory: SocketFactory,
    private opts: DiscoveryOptions = DEFAULT_DISCOVERY,
  ) {}

  getSnapshot = () => this.snap;

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  private emit(patch: Partial<DiscoverySnapshot> = {}) {
    const found = [...this.found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.ip.localeCompare(b.ip));
    this.snap = { ...this.snap, ...patch, found };
    this.listeners.forEach((l) => l());
  }

  /** Reference-counted: discovery runs while at least one screen wants it. */
  acquire(): () => void {
    this.users++;
    if (this.users === 1) this.start();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.users--;
      if (this.users === 0) this.stop();
    };
  }

  private start() {
    let socket: DatagramSocket;
    try {
      socket = this.factory();
    } catch (e) {
      this.emit({ running: false, error: (e as Error).message });
      return;
    }
    this.socket = socket;
    socket.on('error', (e) => this.emit({ error: e?.message ?? 'Discovery failed' }));
    socket.on('message', (msg, rinfo) => {
      const p = parseAnnouncement(utf8Decode(msg), rinfo?.address);
      if (!p) return;
      const prev = this.found.get(p.serial);
      this.found.set(p.serial, p);
      if (!prev || prev.ip !== p.ip || prev.name !== p.name || prev.connect !== p.connect) this.emit();
    });
    const onBound = () => {
      if (this.socket !== socket) return;
      try {
        socket.setBroadcast(true);
      } catch {
        // ignore
      }
      try {
        socket.addMembership(SSDP_GROUP);
      } catch {
        // No multicast on this network/interface: broadcasts and M-SEARCH replies still work.
      }
      this.emit({ running: true, error: null });
      this.search();
      this.timer = setInterval(() => {
        this.expire();
        this.search();
      }, this.opts.intervalMs);
    };
    try {
      socket.bind(this.opts.listenPort, onBound);
    } catch (e) {
      this.emit({ running: false, error: (e as Error).message });
    }
  }

  private search() {
    const s = this.socket;
    if (!s) return;
    for (const t of this.opts.searchTargets) {
      const msg = utf8Encode(mSearch(t.port));
      try {
        s.send(msg, 0, msg.length, t.port, t.address, () => {});
      } catch {
        // ignore; some networks refuse broadcast sends
      }
    }
  }

  private expire() {
    const cutoff = Date.now() - this.opts.ttlMs;
    let changed = false;
    for (const [k, v] of this.found) {
      if (v.seenAt < cutoff) {
        this.found.delete(k);
        changed = true;
      }
    }
    if (changed) this.emit();
  }

  private stop() {
    clearInterval(this.timer);
    const s = this.socket;
    this.socket = null;
    try {
      s?.close();
    } catch {
      // ignore
    }
    this.emit({ running: false });
  }
}
