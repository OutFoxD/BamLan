/**
 * Minimal MQTT 3.1.1 client — just what a Bambu printer needs:
 * CONNECT (user/pass), SUBSCRIBE, PUBLISH (QoS 0 out, QoS 0/1 in), PING, DISCONNECT.
 *
 * Transport-agnostic: give it any connected ByteStream (react-native-tcp-socket
 * TLS socket on the phone, node:tls in tests).
 */
import { ByteStream, concat, utf8Decode, utf8Encode } from './bytes';

export type MqttErrorCode = 'auth' | 'refused' | 'timeout' | 'closed' | 'protocol';

export class MqttError extends Error {
  code: MqttErrorCode;
  constructor(code: MqttErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface MqttConnectOptions {
  clientId: string;
  username?: string;
  password?: string;
  keepAliveSec?: number;
  connectTimeoutMs?: number;
}

type MessageHandler = (topic: string, payload: Uint8Array) => void;
type CloseHandler = (err?: MqttError) => void;

const CONNECT = 1;
const CONNACK = 2;
const PUBLISH = 3;
const PUBACK = 4;
const SUBSCRIBE = 8;
const SUBACK = 9;
const PINGREQ = 12;
const PINGRESP = 13;
const DISCONNECT = 14;

function encodeLength(len: number): number[] {
  const out: number[] = [];
  do {
    let byte = len % 128;
    len = Math.floor(len / 128);
    if (len > 0) byte |= 0x80;
    out.push(byte);
  } while (len > 0);
  return out;
}

function str(s: string): Uint8Array {
  const b = utf8Encode(s);
  const out = new Uint8Array(b.length + 2);
  out[0] = b.length >> 8;
  out[1] = b.length & 0xff;
  out.set(b, 2);
  return out;
}

function packet(header: number, ...parts: Uint8Array[]): Uint8Array {
  const bodyLen = parts.reduce((n, p) => n + p.length, 0);
  const len = encodeLength(bodyLen);
  const out = new Uint8Array(1 + len.length + bodyLen);
  out[0] = header;
  out.set(len, 1);
  let off = 1 + len.length;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

export class MqttClient {
  private stream: ByteStream;
  private buf: Uint8Array = new Uint8Array(0);
  private nextId = 1;
  private messageHandlers: MessageHandler[] = [];
  private closeHandlers: CloseHandler[] = [];
  private pending = new Map<number, (ok: boolean) => void>();
  private connack?: (rc: number) => void;
  private pingTimer?: ReturnType<typeof setInterval>;
  private lastRx = Date.now();
  private keepAliveSec = 30;
  private closed = false;

  constructor(stream: ByteStream) {
    this.stream = stream;
    stream.onData((chunk) => this.onData(chunk));
    stream.onClose((err) => this.shutdown(new MqttError('closed', err?.message ?? 'Connection closed')));
  }

  onMessage(h: MessageHandler) {
    this.messageHandlers.push(h);
  }

  onClose(h: CloseHandler) {
    this.closeHandlers.push(h);
  }

  get isClosed() {
    return this.closed;
  }

  connect(opts: MqttConnectOptions): Promise<void> {
    this.keepAliveSec = opts.keepAliveSec ?? 30;
    let flags = 0x02; // clean session
    const payload: Uint8Array[] = [str(opts.clientId)];
    if (opts.username != null) {
      flags |= 0x80;
      payload.push(str(opts.username));
    }
    if (opts.password != null) {
      flags |= 0x40;
      payload.push(str(opts.password));
    }
    const variable = Uint8Array.from([
      0, 4, 0x4d, 0x51, 0x54, 0x54, // "MQTT"
      4, // protocol level 3.1.1
      flags,
      this.keepAliveSec >> 8,
      this.keepAliveSec & 0xff,
    ]);

    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.connack = undefined;
        reject(new MqttError('timeout', 'No CONNACK from printer'));
        this.end();
      }, opts.connectTimeoutMs ?? 8000);

      const onEarlyClose: CloseHandler = (err) => {
        clearTimeout(timer);
        reject(err ?? new MqttError('closed', 'Connection closed'));
      };
      this.closeHandlers.push(onEarlyClose);

      this.connack = (rc) => {
        clearTimeout(timer);
        this.closeHandlers = this.closeHandlers.filter((h) => h !== onEarlyClose);
        this.connack = undefined;
        if (rc === 0) {
          this.startKeepAlive();
          resolve();
        } else if (rc === 4 || rc === 5) {
          reject(new MqttError('auth', 'Printer rejected the access code'));
          this.end();
        } else {
          reject(new MqttError('refused', `Connection refused (code ${rc})`));
          this.end();
        }
      };
      this.send(packet(CONNECT << 4, variable, ...payload));
    });
  }

  subscribe(topic: string, qos: 0 | 1 = 0): Promise<void> {
    const id = this.allocId();
    const body = concat(Uint8Array.from([id >> 8, id & 0xff]), concat(str(topic), Uint8Array.from([qos])));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new MqttError('timeout', 'Subscribe timed out'));
      }, 8000);
      this.pending.set(id, (ok) => {
        clearTimeout(timer);
        if (ok) resolve();
        else reject(new MqttError('refused', `Subscription to ${topic} was refused`));
      });
      this.send(packet((SUBSCRIBE << 4) | 0x02, body));
    });
  }

  publish(topic: string, payload: string | Uint8Array) {
    const data = typeof payload === 'string' ? utf8Encode(payload) : payload;
    this.send(packet(PUBLISH << 4, str(topic), data));
  }

  /** Graceful close. */
  end() {
    if (this.closed) return;
    try {
      this.send(Uint8Array.from([DISCONNECT << 4, 0]));
    } catch {
      // ignore
    }
    this.shutdown();
    try {
      this.stream.destroy();
    } catch {
      // ignore
    }
  }

  private allocId() {
    const id = this.nextId;
    this.nextId = this.nextId >= 0xffff ? 1 : this.nextId + 1;
    return id;
  }

  private send(data: Uint8Array) {
    if (this.closed) return;
    this.stream.write(data);
  }

  private startKeepAlive() {
    const ms = this.keepAliveSec * 1000;
    this.pingTimer = setInterval(() => {
      if (Date.now() - this.lastRx > ms * 1.5) {
        this.shutdown(new MqttError('timeout', 'Printer stopped responding'));
        try {
          this.stream.destroy();
        } catch {
          // ignore
        }
        return;
      }
      this.send(Uint8Array.from([PINGREQ << 4, 0]));
    }, Math.max(1000, ms * 0.6));
  }

  private shutdown(err?: MqttError) {
    if (this.closed) return;
    this.closed = true;
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pending.forEach((cb) => cb(false));
    this.pending.clear();
    const handlers = this.closeHandlers;
    this.closeHandlers = [];
    handlers.forEach((h) => h(err));
  }

  private onData(chunk: Uint8Array) {
    this.lastRx = Date.now();
    this.buf = concat(this.buf, chunk);
    // Parse as many complete packets as we have.
    while (this.buf.length >= 2) {
      let mult = 1;
      let len = 0;
      let i = 1;
      let complete = false;
      for (; i < 5 && i < this.buf.length; i++) {
        const b = this.buf[i];
        len += (b & 0x7f) * mult;
        mult *= 128;
        if ((b & 0x80) === 0) {
          complete = true;
          i++;
          break;
        }
      }
      if (!complete) {
        if (this.buf.length >= 5) {
          this.shutdown(new MqttError('protocol', 'Malformed packet length'));
          this.stream.destroy();
        }
        return;
      }
      const total = i + len;
      if (this.buf.length < total) return;
      const header = this.buf[0];
      const body = this.buf.subarray(i, total);
      this.handle(header, body);
      this.buf = this.buf.subarray(total);
    }
  }

  private handle(header: number, body: Uint8Array) {
    const type = header >> 4;
    switch (type) {
      case CONNACK:
        this.connack?.(body[1]);
        break;
      case SUBACK: {
        const id = (body[0] << 8) | body[1];
        const ok = body.length > 2 && body[2] !== 0x80;
        this.pending.get(id)?.(ok);
        this.pending.delete(id);
        break;
      }
      case PUBLISH: {
        const qos = (header >> 1) & 3;
        const tlen = (body[0] << 8) | body[1];
        const topic = utf8Decode(body, 2, 2 + tlen);
        let off = 2 + tlen;
        if (qos > 0) {
          const id = (body[off] << 8) | body[off + 1];
          off += 2;
          if (qos === 1) this.send(Uint8Array.from([PUBACK << 4, 2, id >> 8, id & 0xff]));
        }
        // Copy: the underlying buffer gets reused on the next chunk.
        const payload = body.slice(off);
        for (const h of this.messageHandlers) h(topic, payload);
        break;
      }
      case PINGRESP:
      default:
        break;
    }
  }
}
