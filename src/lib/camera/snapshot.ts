/**
 * One still from the printer's camera, for a notification: a JPEG frame from the A1/P1
 * camera, or an H.264 keyframe from the X1/H2 camera decoded natively. Null if there's
 * no camera or nothing arrived in time.
 */
import type { PrinterConfig } from '../bambu/connection';
import { modelInfo } from '../bambu/models';
import { dbg } from '../debug';
import { fromBase64, TlsOpener, toBase64 } from '../net/bytes';
import { startJpegStream } from './jpegStream';
import { startRtsp, StreamOpener } from './rtsp';

export interface SnapshotDeps {
  openTls: TlsOpener;
  open: StreamOpener;
  /** Saves bytes (or makes an empty file) for `key`, returns its file:// uri. */
  file: (key: string, bytes?: Uint8Array) => string;
  /** Native H.264 keyframe decoder; false if it couldn't. */
  keyframeToJpeg: (base64: string, outPath: string) => Promise<boolean>;
}

export function cameraUrlFor(config: PrinterConfig, model = config.model): { kind: 'rtsp' | 'jpeg'; url: string } | null {
  if (config.cameraMode === 'off') return null;
  if (config.cameraMode === 'custom') {
    const url = (config.cameraUrl ?? '').trim();
    return /^rtsps?:\/\//i.test(url) ? { kind: 'rtsp', url } : null;
  }
  const kind = modelInfo(model).camera;
  if (kind === 'jpeg') return { kind, url: config.host.trim() };
  if (kind === 'rtsp')
    return {
      kind,
      url: `rtsps://bblp:${encodeURIComponent(config.accessCode.trim())}@${config.host.trim()}:322/streaming/live/1`,
    };
  return null;
}

export async function takeSnapshot(
  config: PrinterConfig,
  model: PrinterConfig['model'],
  key: string,
  deps: SnapshotDeps,
  timeoutMs = 10_000,
): Promise<string | null> {
  const cam = cameraUrlFor(config, model);
  if (!cam) return null;
  const t0 = Date.now();
  try {
    if (cam.kind === 'jpeg') {
      const dataUri = await firstOf<string>(timeoutMs, (done, fail) => {
        const h = startJpegStream(deps.openTls, cam.url, config.accessCode, (uri) => done(uri), fail);
        return () => h.stop();
      });
      const uri = deps.file(key, fromBase64(dataUri.slice(dataUri.indexOf(',') + 1)));
      dbg('camera', `snapshot (jpeg) in ${Date.now() - t0} ms`);
      return uri;
    }
    const keyframe = await firstOf<Uint8Array>(timeoutMs, (done, fail) => {
      const h = startRtsp(cam.url, deps.open, {
        onInfo: () => {},
        onFrame: (au) => {
          if (au.key) done(au.data);
        },
        onError: fail,
      });
      return () => h.stop();
    });
    const uri = deps.file(key);
    const ok = await deps.keyframeToJpeg(toBase64(keyframe), uri);
    dbg('camera', `snapshot (h264 keyframe ${keyframe.length} bytes) ${ok ? 'decoded' : 'could not be decoded'} in ${Date.now() - t0} ms`);
    return ok ? uri : null;
  } catch (e) {
    dbg('camera', `snapshot failed after ${Date.now() - t0} ms: ${(e as Error).message}`);
    return null;
  }
}

/** Runs `start` until it reports a value, fails or times out; always stops it. */
function firstOf<T>(
  timeoutMs: number,
  start: (done: (v: T) => void, fail: (msg: string) => void) => () => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let stop: (() => void) | null = null;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // Stop after the current callback returns (a microtask: timers may be paused).
      void Promise.resolve().then(() => stop?.());
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new Error('no picture in time'))), timeoutMs);
    stop = start(
      (v) => finish(() => resolve(v)),
      (msg) => finish(() => reject(new Error(msg))),
    );
    if (settled) stop();
  });
}
