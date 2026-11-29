/**
 * One live MQTT connection to one printer, with auto-reconnect.
 * Exposes an immutable snapshot for useSyncExternalStore.
 */
import { addSecret, dbg, describeError } from '../debug';
import { TlsOpener, utf8Decode } from '../net/bytes';
import { MqttClient, MqttError } from '../net/mqtt';
import { Command, cmd } from './commands';
import { DEFAULT_HOLD_MS, Hold } from './holds';
import { modelFromProductName, modelFromSerial, PrinterModel } from './models';
import { mergeReport, normalize, PrinterStatus, RawReport } from './state';

export type { Hold } from './holds';

/** 'direct' is a leftover from the VLC player and is treated as 'auto'. */
export type CameraMode = 'auto' | 'direct' | 'custom' | 'off';

export interface PrinterConfig {
  id: string;
  name: string;
  host: string;
  serial: string;
  accessCode: string;
  model?: PrinterModel;
  cameraMode: CameraMode;
  cameraUrl?: string;
  demo?: boolean;
}

export type ConnStatus = 'idle' | 'connecting' | 'online' | 'offline';
export type ConnErrorKind = 'auth' | 'unreachable' | 'timeout' | 'nodata' | 'other';

export interface ConnSnapshot {
  status: ConnStatus;
  error: string | null;
  errorKind: ConnErrorKind | null;
  printer: PrinterStatus | null;
  lastUpdate: number | null;
  detectedModel: PrinterModel | null;
}

export interface PrinterLink {
  readonly config: PrinterConfig;
  getSnapshot(): ConnSnapshot;
  subscribe(listener: () => void): () => void;
  start(): void;
  stop(): void;
  /**
   * Returns false if not connected. A `hold` shows the new value right away and
   * keeps it until the printer reports it (or the hold times out).
   */
  send(command: Command, hold?: Hold | Hold[]): boolean;
  refresh(): void;
}

const BACKOFF_MS = [1000, 2000, 4000, 8000, 15000, 30000];

export class PrinterConnection implements PrinterLink {
  readonly config: PrinterConfig;
  private openTls: TlsOpener;
  private listeners = new Set<() => void>();
  private snap: ConnSnapshot = {
    status: 'idle',
    error: null,
    errorKind: null,
    printer: null,
    lastUpdate: null,
    detectedModel: null,
  };
  private raw: RawReport = {};
  private version: RawReport | undefined;
  private reported: PrinterStatus | null = null;
  private holds = new Map<string, Hold & { until: number }>();
  private holdTimer?: ReturnType<typeof setTimeout>;
  private flushTimer?: ReturnType<typeof setTimeout>;
  private flushPatch: Partial<ConnSnapshot> = {};
  private client: MqttClient | null = null;
  private running = false;
  private attempt = 0;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private noDataTimer?: ReturnType<typeof setTimeout>;
  private generation = 0;

  constructor(config: PrinterConfig, openTls: TlsOpener) {
    this.config = config;
    this.openTls = openTls;
    addSecret(config.accessCode);
    addSecret(config.serial, 4);
  }

  getSnapshot = () => this.snap;

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  private set(patch: Partial<ConnSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    this.listeners.forEach((l) => l());
  }

  get requestTopic() {
    return `device/${this.config.serial.trim()}/request`;
  }

  get reportTopic() {
    return `device/${this.config.serial.trim()}/report`;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.attempt = 0;
    void this.connectOnce();
  }

  stop() {
    this.running = false;
    this.generation++;
    clearTimeout(this.retryTimer);
    clearTimeout(this.noDataTimer);
    clearTimeout(this.holdTimer);
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    this.holds.clear();
    this.client?.end();
    this.client = null;
    this.set({ status: 'idle' });
  }

  send(command: Command, hold?: Hold | Hold[]): boolean {
    if (!this.client || this.client.isClosed || this.snap.status !== 'online') return false;
    this.client.publish(this.requestTopic, JSON.stringify(command));
    const holds = hold ? (Array.isArray(hold) ? hold : [hold]) : [];
    for (const h of holds)
      this.holds.set(h.key, {
        ...h,
        until: Date.now() + (h.ms ?? DEFAULT_HOLD_MS),
      });
    if (holds.length) this.publishPrinter();
    return true;
  }

  /** Printer state as reported, with any pending holds laid on top. */
  private publishPrinter(patch: Partial<ConnSnapshot> = {}) {
    const now = Date.now();
    let s = this.reported;
    if (s) {
      for (const [key, h] of this.holds) {
        if (h.confirmed(s) || now > h.until) this.holds.delete(key);
      }
      for (const h of this.holds.values()) s = h.apply(s);
    }
    clearTimeout(this.holdTimer);
    if (this.holds.size) {
      // Re-check when the next hold runs out, even if no report arrives.
      const next = Math.min(...[...this.holds.values()].map((h) => h.until));
      this.holdTimer = setTimeout(() => this.publishPrinter(), Math.max(50, next - now + 10));
    }
    this.set({ ...patch, printer: s });
  }

  refresh() {
    this.send(cmd.pushAll());
  }

  private scheduleRetry(kind: ConnErrorKind) {
    if (!this.running) return;
    clearTimeout(this.retryTimer);
    const base = BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)];
    const delay = kind === 'auth' ? 30000 : base;
    this.attempt++;
    this.retryTimer = setTimeout(() => void this.connectOnce(), delay);
  }

  private fail(kind: ConnErrorKind, message: string) {
    this.set({ status: 'offline', errorKind: kind, error: message });
    this.scheduleRetry(kind);
  }

  private async connectOnce() {
    if (!this.running) return;
    const gen = ++this.generation;
    const { host, serial, accessCode } = this.config;
    dbg('mqtt', `${this.config.name}: connecting to ${host.trim()}:8883 (attempt ${this.attempt + 1}, model ${this.config.model ?? 'auto'})`);
    this.set({ status: 'connecting' });

    let stream;
    try {
      stream = await this.openTls(host.trim(), 8883, 6000);
    } catch (e) {
      if (gen !== this.generation) return;
      dbg('mqtt', `${this.config.name}: TLS to the printer failed: ${describeError(e)}`);
      this.fail('unreachable', `Can't reach ${host}. Same Wi-Fi? LAN mode on?`);
      return;
    }
    if (gen !== this.generation) {
      stream.destroy();
      return;
    }

    const client = new MqttClient(stream);
    this.client = client;
    client.onMessage((topic, payload) => {
      if (gen === this.generation) this.onMessage(topic, payload);
    });

    try {
      await client.connect({
        clientId: `bamlan-${Math.random().toString(36).slice(2, 10)}`,
        username: 'bblp',
        password: accessCode.trim(),
        keepAliveSec: 30,
      });
      await client.subscribe(this.reportTopic);
    } catch (e) {
      if (gen !== this.generation) return;
      client.end();
      const err = e as MqttError;
      dbg('mqtt', `${this.config.name}: MQTT login failed: ${describeError(e)}`);
      if (err.code === 'auth') this.fail('auth', 'Access code was rejected. Check it on the printer screen.');
      else if (err.code === 'timeout') this.fail('timeout', 'Printer did not answer. Is LAN mode enabled?');
      else this.fail('other', err.message || 'Connection failed');
      return;
    }
    if (gen !== this.generation) {
      client.end();
      return;
    }

    client.onClose((err) => {
      if (gen !== this.generation) return;
      clearTimeout(this.noDataTimer);
      this.client = null;
      dbg('mqtt', `${this.config.name}: connection lost${err ? `: ${describeError(err)}` : ''}`);
      this.fail(err?.code === 'timeout' ? 'timeout' : 'other', 'Connection lost. Reconnecting…');
    });

    this.attempt = 0;
    dbg('mqtt', `${this.config.name}: online`);
    this.set({ status: 'online', error: null, errorKind: null });
    client.publish(this.requestTopic, JSON.stringify(cmd.pushAll()));
    client.publish(this.requestTopic, JSON.stringify(cmd.getVersion()));

    clearTimeout(this.noDataTimer);
    this.noDataTimer = setTimeout(() => {
      if (gen === this.generation && this.snap.lastUpdate === null) {
        dbg('mqtt', `${this.config.name}: connected, but no report after 10 s (wrong serial?)`);
        this.set({
          errorKind: 'nodata',
          error: `Connected, but no data for serial ${serial}. Double-check the serial number.`,
        });
      }
    }, 10000);
  }

  private onMessage(_topic: string, payload: Uint8Array) {
    let msg: RawReport;
    try {
      msg = JSON.parse(utf8Decode(payload));
    } catch {
      return;
    }
    if (msg?.info?.command === 'get_version') {
      this.version = msg;
      const product = msg.info.module?.find?.((m: any) => m?.name === 'ota')?.product_name;
      const detected = modelFromProductName(product) ?? modelFromSerial(this.config.serial) ?? null;
      const modules = (msg.info.module ?? [])
        .map((m: any) => `${m?.name}${m?.product_name ? `="${m.product_name}"` : ''}${m?.hw_ver ? ` hw ${m.hw_ver}` : ''}`)
        .join(', ');
      dbg('mqtt', `${this.config.name}: get_version product "${product}" -> model ${detected ?? 'unknown'}; modules: ${modules}`);
      if (this.reported) this.reported = normalize(this.raw, this.version);
      this.publishPrinter({ detectedModel: detected });
      return;
    }
    if (!msg?.print || typeof msg.print !== 'object') return;
    // Command acks (e.g. {"print":{"command":"gcode_line","result":"success"}}) carry no status.
    if (msg.print.command && msg.print.command !== 'push_status') return;

    this.raw = mergeReport(this.raw, { print: msg.print });
    const patch: Partial<ConnSnapshot> = { lastUpdate: Date.now() };
    if (this.snap.errorKind === 'nodata') {
      patch.error = null;
      patch.errorKind = null;
    }
    // X1 printers can send several reports a second; re-render at most ~6x/s.
    Object.assign(this.flushPatch, patch);
    if (this.flushTimer) return;
    const first = this.reported === null;
    this.flushTimer = setTimeout(
      () => {
        this.flushTimer = undefined;
        this.reported = normalize(this.raw, this.version);
        const p = this.flushPatch;
        this.flushPatch = {};
        this.publishPrinter(p);
      },
      first ? 0 : 160,
    );
  }
}
