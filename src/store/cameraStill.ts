/**
 * One picture from a printer's camera, as a file: what the live view shows if it's
 * playing (no second camera connection), otherwise a quick snapshot of its own.
 */
import type { PrinterConfig } from '@/lib/bambu/connection';
import type { PrinterModel } from '@/lib/bambu/models';
import { cameraUrlFor, takeSnapshot } from '@/lib/camera/snapshot';
import { liveStill } from '@/lib/camera/stills';
import { snapshotFile } from '@/lib/files/local';
import { fromBase64 } from '@/lib/net/bytes';
import { openTcp, openTls } from '@/lib/net/tls';

import { background } from '../../modules/bamlan-background';

export const hasCamera = (cfg: PrinterConfig, model?: PrinterModel) =>
  background.available && !cfg.demo && cameraUrlFor(cfg, model) !== null;

export async function grabStill(cfg: PrinterConfig, model?: PrinterModel): Promise<string | null> {
  const key = `${cfg.id}-colour-${Date.now()}`;
  const live = await liveStill(cfg.id);
  if (live) return snapshotFile(key, fromBase64(live.slice(live.indexOf(',') + 1)));
  return takeSnapshot(cfg, model, key, {
    openTls,
    open: (host, port, tls, timeoutMs) => (tls ? openTls(host, port, timeoutMs) : openTcp(host, port, timeoutMs)),
    file: snapshotFile,
    keyframeToJpeg: (b64, out) => background.keyframeToJpeg(b64, out),
  });
}
