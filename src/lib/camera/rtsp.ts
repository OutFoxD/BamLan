/**
 * Minimal RTSP client for the printer camera (X1 / P2 / H2: rtsps on port 322).
 *
 * OPTIONS → DESCRIBE → SETUP (RTP over the same TCP connection) → PLAY, with
 * Basic or Digest auth, then H.264 RTP depacketizing into Annex-B access units
 * that a decoder can take directly. No native video player involved.
 */
import { dbg } from '../debug';
import { ByteStream, concat, fromBase64, indexOfAscii, toBase64, utf8Decode, utf8Encode } from '../net/bytes';
import { md5Hex } from '../net/md5';

export type StreamOpener = (host: string, port: number, tls: boolean, timeoutMs: number) => Promise<ByteStream>;

export interface AccessUnit {
  /** Annex-B bytes (00 00 00 01 + NAL …). Keyframes carry SPS/PPS. */
  data: Uint8Array;
  key: boolean;
  /** RTP timestamp in 90 kHz units. */
  rtpTime: number;
}

export interface StreamInfo {
  codec: string; // WebCodecs codec string, e.g. avc1.640028
}

export interface RtspHandlers {
  onInfo(info: StreamInfo): void;
  onFrame(au: AccessUnit): void;
  onError(message: string): void;
  onClose?(): void;
}

export interface RtspHandle {
  stop(): void;
}

interface ParsedUrl {
  tls: boolean;
  host: string;
  port: number;
  user: string;
  pass: string;
  /** URL without credentials, used in requests. */
  bare: string;
}

export function parseRtspUrl(url: string): ParsedUrl {
  const m = /^(rtsps?):\/\/(?:([^:@/]*)(?::([^@/]*))?@)?([^:/]+)(?::(\d+))?(\/.*)?$/i.exec(url.trim());
  if (!m) throw new Error('Not an rtsp:// or rtsps:// URL');
  const tls = m[1].toLowerCase() === 'rtsps';
  const port = m[5] ? Number(m[5]) : tls ? 322 : 554;
  const path = m[6] ?? '/';
  return {
    tls,
    host: m[4],
    port,
    user: decodeURIComponent(m[2] ?? ''),
    pass: decodeURIComponent(m[3] ?? ''),
    bare: `${m[1].toLowerCase()}://${m[4]}:${port}${path}`,
  };
}

interface Response {
  status: number;
  reason: string;
  headers: Record<string, string[]>;
  body: string;
}

const h = (r: Response, name: string) => r.headers[name.toLowerCase()]?.[0];

/** Parses `Digest realm="x", nonce="y"` style parameters. */
function authParams(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /(\w+)=(?:"([^"]*)"|([^,\s]*))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? '';
  return out;
}

/** SDP → video track details. */
export function parseSdp(sdp: string) {
  const lines = sdp.split(/\r?\n/);
  let inVideo = false;
  let pt = -1;
  let encoding = '';
  let control = '';
  let sprop = '';
  for (const line of lines) {
    if (line.startsWith('m=')) {
      if (inVideo && pt >= 0) break; // first video section only
      inVideo = line.startsWith('m=video');
      if (inVideo) pt = Number(line.split(' ')[3]);
      continue;
    }
    if (!inVideo) continue;
    if (line.startsWith('a=rtpmap:')) {
      const [p, enc] = line.slice(9).split(' ');
      if (Number(p) === pt) encoding = (enc ?? '').split('/')[0].toUpperCase();
    } else if (line.startsWith('a=control:')) {
      control = line.slice(10).trim();
    } else if (line.startsWith('a=fmtp:')) {
      const m = /sprop-parameter-sets=([^;\s]+)/.exec(line);
      if (m) sprop = m[1];
    }
  }
  return { found: pt >= 0, pt, encoding, control, sprop };
}

export function avcCodecString(sps: Uint8Array): string {
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  return `avc1.${hex(sps[1])}${hex(sps[2])}${hex(sps[3])}`;
}

const START = Uint8Array.from([0, 0, 0, 1]);

/**
 * H.264 RTP depacketizer (RFC 6184: single NAL, STAP-A, FU-A).
 * Emits whole access units; drops anything damaged by packet loss until the
 * next keyframe.
 */
export class H264Depacketizer {
  private nals: Uint8Array[] = [];
  private fu: Uint8Array[] | null = null;
  private time = -1;
  private lastSeq = -1;
  private broken = false;
  private waitKey = true;
  sps: Uint8Array | null = null;
  pps: Uint8Array | null = null;

  constructor(private emit: (au: AccessUnit) => void) {}

  push(packet: Uint8Array) {
    if (packet.length < 12 || packet[0] >> 6 !== 2) return;
    const cc = packet[0] & 0x0f;
    const hasExt = (packet[0] & 0x10) !== 0;
    const padded = (packet[0] & 0x20) !== 0;
    const marker = (packet[1] & 0x80) !== 0;
    const seq = (packet[2] << 8) | packet[3];
    const time = ((packet[4] << 24) | (packet[5] << 16) | (packet[6] << 8) | packet[7]) >>> 0;
    let off = 12 + cc * 4;
    if (hasExt) {
      if (packet.length < off + 4) return;
      off += 4 + ((packet[off + 2] << 8) | packet[off + 3]) * 4;
    }
    let end = packet.length;
    if (padded) end -= packet[end - 1];
    if (off >= end) return;

    if (this.lastSeq >= 0 && seq !== ((this.lastSeq + 1) & 0xffff)) {
      this.broken = true; // lost packets: this frame and its followers are unusable
      this.fu = null;
    }
    this.lastSeq = seq;

    if (this.time !== -1 && time !== this.time) this.flush();
    this.time = time;

    const payload = packet.subarray(off, end);
    const type = payload[0] & 0x1f;
    if (type >= 1 && type <= 23) {
      this.addNal(payload);
    } else if (type === 24) {
      // STAP-A: [2-byte size][NAL]...
      let p = 1;
      while (p + 2 <= payload.length) {
        const size = (payload[p] << 8) | payload[p + 1];
        p += 2;
        if (size === 0 || p + size > payload.length) break;
        this.addNal(payload.subarray(p, p + size));
        p += size;
      }
    } else if (type === 28 && payload.length > 2) {
      // FU-A
      const fuHeader = payload[1];
      const startBit = (fuHeader & 0x80) !== 0;
      const endBit = (fuHeader & 0x40) !== 0;
      if (startBit) {
        this.fu = [Uint8Array.from([(payload[0] & 0xe0) | (fuHeader & 0x1f)]), payload.slice(2)];
      } else if (this.fu) {
        this.fu.push(payload.slice(2));
      }
      if (endBit && this.fu) {
        const parts = this.fu;
        this.fu = null;
        let total = 0;
        for (const x of parts) total += x.length;
        const nal = new Uint8Array(total);
        let o = 0;
        for (const x of parts) {
          nal.set(x, o);
          o += x.length;
        }
        this.addNal(nal);
      }
    }
    if (marker) this.flush();
  }

  private addNal(nal: Uint8Array) {
    const type = nal[0] & 0x1f;
    if (type === 7) this.sps = nal.slice();
    else if (type === 8) this.pps = nal.slice();
    this.nals.push(nal);
  }

  private flush() {
    const nals = this.nals;
    this.nals = [];
    this.fu = null;
    if (!nals.length) return;
    const key = nals.some((n) => (n[0] & 0x1f) === 5);
    if (key) {
      this.broken = false;
      this.waitKey = false;
    }
    if (this.broken || this.waitKey) return;

    const parts: Uint8Array[] = [];
    if (key) {
      const hasSps = nals.some((n) => (n[0] & 0x1f) === 7);
      const hasPps = nals.some((n) => (n[0] & 0x1f) === 8);
      if (!hasSps && this.sps) parts.push(this.sps);
      if (!hasPps && this.pps) parts.push(this.pps);
    }
    parts.push(...nals);
    let total = 0;
    for (const p of parts) total += 4 + p.length;
    const out = new Uint8Array(total);
    let o = 0;
    for (const p of parts) {
      out.set(START, o);
      out.set(p, o + 4);
      o += 4 + p.length;
    }
    this.emit({ data: out, key, rtpTime: this.time });
  }
}

/**
 * Connects and streams until stop(). Errors are reported once via onError,
 * with a message meant for the person looking at the app.
 */
export function startRtsp(url: string, open: StreamOpener, handlers: RtspHandlers): RtspHandle {
  let stopped = false;
  let stream: ByteStream | null = null;
  let keepAlive: ReturnType<typeof setInterval> | undefined;
  let stall: ReturnType<typeof setTimeout> | undefined;
  let failed = false;

  const fail = (msg: string) => {
    if (stopped || failed) return;
    failed = true;
    dbg('camera', `error: ${msg}`);
    handlers.onError(msg);
    cleanup();
  };

  const cleanup = () => {
    clearInterval(keepAlive);
    clearTimeout(stall);
    try {
      stream?.destroy();
    } catch {
      // ignore
    }
    stream = null;
  };

  let u: ParsedUrl;
  try {
    u = parseRtspUrl(url);
  } catch (e) {
    setTimeout(() => fail((e as Error).message), 0);
    return { stop: () => (stopped = true) };
  }

  void (async () => {
    try {
      dbg('camera', `rtsp connect ${u.host}:${u.port}${u.tls ? ' (tls)' : ''}`);
      stream = await open(u.host, u.port, u.tls, 6000);
    } catch {
      fail(`Can't reach the camera at ${u.host}:${u.port}`);
      return;
    }
    if (stopped) return cleanup();
    const s = stream;

    // ---- connection reader: RTSP responses and $-framed RTP, mixed
    let buf: Uint8Array = new Uint8Array(0);
    let waiting: ((r: Response) => void) | null = null;
    let videoChannel = 0;
    const depack = new H264Depacketizer((au) => {
      resetStall();
      handlers.onFrame(au);
    });
    const resetStall = () => {
      clearTimeout(stall);
      stall = setTimeout(() => fail('The camera stopped sending video'), 12000);
    };

    s.onClose(() => {
      if (!stopped && !failed) fail('The camera closed the connection');
      handlers.onClose?.();
    });
    s.onData((chunk) => {
      buf = buf.length ? concat(buf, chunk) : chunk;
      while (buf.length) {
        if (buf[0] === 0x24) {
          if (buf.length < 4) return;
          const len = (buf[2] << 8) | buf[3];
          if (buf.length < 4 + len) return;
          if (buf[1] === videoChannel) depack.push(buf.subarray(4, 4 + len));
          buf = buf.subarray(4 + len);
          continue;
        }
        const end = indexOfAscii(buf, '\r\n\r\n');
        if (end < 0) {
          if (buf.length > 65536) return fail('Unexpected data from the camera');
          return;
        }
        const head = utf8Decode(buf, 0, end).split('\r\n');
        const headers: Record<string, string[]> = {};
        for (const line of head.slice(1)) {
          const i = line.indexOf(':');
          if (i > 0) (headers[line.slice(0, i).trim().toLowerCase()] ??= []).push(line.slice(i + 1).trim());
        }
        const bodyLen = Number(headers['content-length']?.[0] ?? 0);
        if (buf.length < end + 4 + bodyLen) return;
        const body = utf8Decode(buf, end + 4, end + 4 + bodyLen);
        buf = buf.subarray(end + 4 + bodyLen);
        const status = /^RTSP\/1\.\d (\d{3}) ?(.*)$/.exec(head[0]);
        if (!status) continue; // a request from the server (rare) — ignore
        const res: Response = { status: Number(status[1]), reason: status[2], headers, body };
        const w = waiting;
        waiting = null;
        w?.(res);
      }
    });

    // ---- requests with auth
    let cseq = 0;
    let session = '';
    let auth: { kind: 'basic' } | { kind: 'digest'; realm: string; nonce: string; opaque?: string; qop?: string } | null =
      null;
    let nc = 0;

    const authHeader = (method: string, uri: string): string | null => {
      if (!auth) return null;
      if (auth.kind === 'basic') return `Basic ${toBase64(utf8Encode(`${u.user}:${u.pass}`))}`;
      const ha1 = md5Hex(`${u.user}:${auth.realm}:${u.pass}`);
      const ha2 = md5Hex(`${method}:${uri}`);
      let line = `Digest username="${u.user}", realm="${auth.realm}", nonce="${auth.nonce}", uri="${uri}"`;
      if (auth.qop && auth.qop.split(',').map((x) => x.trim()).includes('auth')) {
        nc++;
        const ncHex = nc.toString(16).padStart(8, '0');
        const cnonce = Math.random().toString(16).slice(2, 10);
        const resp = md5Hex(`${ha1}:${auth.nonce}:${ncHex}:${cnonce}:auth:${ha2}`);
        line += `, qop=auth, nc=${ncHex}, cnonce="${cnonce}", response="${resp}"`;
      } else {
        line += `, response="${md5Hex(`${ha1}:${auth.nonce}:${ha2}`)}"`;
      }
      if (auth.opaque) line += `, opaque="${auth.opaque}"`;
      return line;
    };

    const send = (method: string, uri: string, extra: Record<string, string> = {}): Promise<Response> =>
      new Promise((resolve, reject) => {
        if (stopped || failed) return reject(new Error('stopped'));
        const lines = [`${method} ${uri} RTSP/1.0`, `CSeq: ${++cseq}`, 'User-Agent: BamLan'];
        const a = authHeader(method, uri);
        if (a) lines.push(`Authorization: ${a}`);
        if (session) lines.push(`Session: ${session}`);
        for (const [k, v] of Object.entries(extra)) lines.push(`${k}: ${v}`);
        const t0 = Date.now();
        const timer = setTimeout(() => {
          dbg('camera', `${method} no answer after 8 s`);
          reject(new Error('timeout'));
        }, 8000);
        waiting = (r) => {
          clearTimeout(timer);
          dbg('camera', `${method} -> ${r.status} (${Date.now() - t0} ms)`);
          resolve(r);
        };
        s.write(utf8Encode(lines.join('\r\n') + '\r\n\r\n'));
      });

    const request = async (method: string, uri: string, extra: Record<string, string> = {}) => {
      let r = await send(method, uri, extra);
      if (r.status === 401) {
        if (!u.user) throw new Error('auth');
        const offers = r.headers['www-authenticate'] ?? [];
        const digest = offers.find((o) => /^digest/i.test(o));
        if (digest) {
          const p = authParams(digest.slice(6));
          auth = { kind: 'digest', realm: p.realm ?? '', nonce: p.nonce ?? '', opaque: p.opaque, qop: p.qop };
        } else {
          auth = { kind: 'basic' };
        }
        r = await send(method, uri, extra);
        if (r.status === 401) throw new Error('auth');
      }
      return r;
    };

    try {
      await request('OPTIONS', u.bare);
      const desc = await request('DESCRIBE', u.bare, { Accept: 'application/sdp' });
      if (desc.status === 404) return fail('The camera stream was not found');
      if (desc.status !== 200) return fail(`The camera refused the stream (${desc.status} ${desc.reason})`);
      const sdp = parseSdp(desc.body);
      if (!sdp.found) return fail('The camera stream has no video');
      if (sdp.encoding && sdp.encoding !== 'H264') return fail(`Unsupported camera codec ${sdp.encoding}`);
      for (const p of sdp.sprop.split(',').filter(Boolean)) {
        const nal = fromBase64(p);
        if ((nal[0] & 0x1f) === 7) depack.sps = nal;
        if ((nal[0] & 0x1f) === 8) depack.pps = nal;
      }

      let base = h(desc, 'content-base') ?? h(desc, 'content-location') ?? u.bare;
      if (!base.endsWith('/')) base += '/';
      const control = sdp.control;
      const track =
        !control || control === '*' ? base.replace(/\/$/, '') : /^rtsps?:\/\//i.test(control) ? control : base + control;

      const setup = await request('SETUP', track, { Transport: 'RTP/AVP/TCP;unicast;interleaved=0-1' });
      if (setup.status !== 200) return fail(`The camera refused the stream (${setup.status} ${setup.reason})`);
      const sess = h(setup, 'session') ?? '';
      session = sess.split(';')[0].trim();
      const timeout = Number(/timeout=(\d+)/.exec(sess)?.[1] ?? 60);
      const ch = /interleaved=(\d+)/.exec(h(setup, 'transport') ?? '');
      if (ch) videoChannel = Number(ch[1]);

      const play = await request('PLAY', base.replace(/\/$/, ''), { Range: 'npt=0.000-' });
      if (play.status !== 200) return fail(`The camera refused to play (${play.status} ${play.reason})`);

      const codec = depack.sps ? avcCodecString(depack.sps) : 'avc1.640028';
      handlers.onInfo({ codec });
      resetStall();

      keepAlive = setInterval(
        () => {
          send('OPTIONS', u.bare).catch(() => {});
        },
        Math.max(5, timeout / 2) * 1000,
      );
    } catch (e) {
      const m = (e as Error).message;
      if (m === 'stopped') return;
      if (m === 'auth') return fail('The camera rejected the access code');
      if (m === 'timeout') return fail('The camera did not answer');
      fail(m || 'Camera connection failed');
    }
  })();

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      cleanup();
    },
  };
}
