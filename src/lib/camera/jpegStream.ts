/**
 * P1 / A1 series camera: TLS on port 6000, an 80-byte auth packet, then a
 * stream of frames — 16-byte header (little-endian payload size) + JPEG.
 */
import { dbg } from '../debug';
import { ByteStream, TlsOpener, concat, toBase64, utf8Encode } from '../net/bytes';

export function authPacket(accessCode: string): Uint8Array {
  const out = new Uint8Array(80);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x40, true);
  dv.setUint32(4, 0x3000, true);
  out.set(utf8Encode('bblp').subarray(0, 32), 16);
  out.set(utf8Encode(accessCode.trim()).subarray(0, 32), 48);
  return out;
}

/** Incremental frame parser; feed it bytes, get complete JPEGs back. */
export class JpegFrameParser {
  private buf: Uint8Array = new Uint8Array(0);

  push(chunk: Uint8Array): Uint8Array[] {
    this.buf = concat(this.buf, chunk);
    const frames: Uint8Array[] = [];
    while (this.buf.length >= 16) {
      const size = this.buf[0] | (this.buf[1] << 8) | (this.buf[2] << 16);
      if (size <= 0 || size > 8 * 1024 * 1024) {
        // Lost sync — drop everything and wait for the next header.
        this.buf = new Uint8Array(0);
        break;
      }
      if (this.buf.length < 16 + size) break;
      const jpeg = this.buf.slice(16, 16 + size);
      this.buf = this.buf.subarray(16 + size);
      if (jpeg[0] === 0xff && jpeg[1] === 0xd8 && jpeg[size - 2] === 0xff && jpeg[size - 1] === 0xd9) {
        frames.push(jpeg);
      }
    }
    return frames;
  }
}

export interface JpegStreamHandle {
  stop(): void;
}

export function startJpegStream(
  opener: TlsOpener,
  host: string,
  accessCode: string,
  onFrame: (dataUri: string) => void,
  onError: (message: string) => void,
): JpegStreamHandle {
  let stopped = false;
  let stream: ByteStream | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stall: ReturnType<typeof setTimeout> | undefined;

  const resetStall = () => {
    clearTimeout(stall);
    stall = setTimeout(() => stream?.destroy(), 15000);
  };

  // Waits longer after each failed attempt (5 s up to 60 s), back to short once frames flow.
  let failures = 0;
  const backoff = () => Math.min(60_000, 5000 * 2 ** Math.min(failures++, 4));

  const connect = async () => {
    if (stopped) return;
    try {
      const s = await opener(host.trim(), 6000, 6000);
      if (stopped) {
        s.destroy();
        return;
      }
      stream = s;
      const parser = new JpegFrameParser();
      let gotFrame = false;
      s.onData((chunk) => {
        resetStall();
        for (const f of parser.push(chunk)) {
          gotFrame = true;
          failures = 0;
          onFrame('data:image/jpeg;base64,' + toBase64(f));
        }
      });
      s.onClose(() => {
        clearTimeout(stall);
        stream = null;
        if (stopped) return;
        if (!gotFrame) {
          dbg('camera', 'jpeg: connection refused before the first frame');
          onError('Camera refused the connection');
        }
        retry = setTimeout(connect, gotFrame ? 3000 : backoff());
      });
      s.write(authPacket(accessCode));
      resetStall();
    } catch {
      if (stopped) return;
      const wait = backoff();
      dbg('camera', `jpeg: can't reach ${host}, next try in ${wait / 1000} s`);
      onError(`Can't reach the camera on ${host}`);
      retry = setTimeout(connect, wait);
    }
  };

  void connect();
  return {
    stop() {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(stall);
      stream?.destroy();
    },
  };
}
