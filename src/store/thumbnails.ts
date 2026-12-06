/**
 * Thumbnails for the models list, made one at a time in the background and kept in the
 * cache (local.ts findThumb/saveThumb), keyed by file name, size and date. The file's own
 * picture when it has one (3MF, G-code, bgcode), else BamLan draws the mesh
 * (src/lib/models/thumbnail.ts). `useThumb(model)` re-renders when one is ready.
 */
import { strFromU8 } from 'fflate';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { dbg, dbgError } from '@/lib/debug';
import { findThumb, ModelFile, readFileBytes, readFileHead, saveThumb, ThumbFiles } from '@/lib/files/local';
import { renderShading, shadingPngs, thumbFrom3mf, thumbFromBgcode, thumbFromGcode } from '@/lib/models/thumbnail';
import { trianglesFrom3mf, trianglesFromStl } from '@/lib/slicer/mesh';

/** Pixels per side; shown at 56 dp. */
const SIZE = 168;
/** Bigger files get an icon: reading them would hold the app up for too long. */
const MAX_BYTES = 120 * 1024 * 1024;
const HEAD = 2 * 1024 * 1024;

const keyOf = (m: ModelFile) => `${m.name}|${m.size}|${Math.round(m.added)}`;
const known = new Map<string, ThumbFiles>();
const queue: ModelFile[] = [];
const queued = new Set<string>();
const listeners = new Set<() => void>();
let running = false;

const pause = () => new Promise<void>((r) => setTimeout(r, 0));

function cached(m: ModelFile): ThumbFiles | null {
  const k = keyOf(m);
  const hit = known.get(k);
  if (hit) return hit;
  try {
    const f = findThumb(k);
    if (f) known.set(k, f);
    return f;
  } catch {
    return null;
  }
}

async function make(m: ModelFile): Promise<ThumbFiles> {
  const k = keyOf(m);
  const n = m.name.toLowerCase();
  if (m.size > MAX_BYTES) return saveThumb(k, [{ ext: 'none', bytes: new Uint8Array(0) }]);
  if (n.endsWith('.gcode') || n.endsWith('.bgcode')) {
    const head = await readFileHead(m.uri, HEAD);
    const t = n.endsWith('.bgcode') ? thumbFromBgcode(head) : thumbFromGcode(strFromU8(head, true));
    return saveThumb(k, [t ? { ext: t.ext, bytes: t.bytes } : { ext: 'none', bytes: new Uint8Array(0) }]);
  }
  if (!n.endsWith('.stl') && !n.endsWith('.3mf')) return saveThumb(k, [{ ext: 'none', bytes: new Uint8Array(0) }]);
  const bytes = await readFileBytes(m.uri);
  if (n.endsWith('.3mf')) {
    const t = thumbFrom3mf(bytes);
    if (t) return saveThumb(k, [{ ext: t.ext, bytes: t.bytes }]);
  }
  await pause();
  const started = Date.now();
  const tris = n.endsWith('.3mf') ? trianglesFrom3mf(bytes) : trianglesFromStl(bytes);
  await pause();
  const { mask, shade } = shadingPngs(await renderShading(tris, SIZE, pause));
  dbg('models', `thumbnail for ${m.name}: ${tris.length / 9} triangles, ${Date.now() - started} ms`);
  return saveThumb(k, [
    { ext: 'mask.png', bytes: mask },
    { ext: 'shade.png', bytes: shade },
  ]);
}

async function pump() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const m = queue.shift()!;
      const k = keyOf(m);
      try {
        known.set(k, await make(m));
      } catch (e) {
        dbgError('models', `thumbnail for ${m.name}`, e);
        try {
          known.set(k, saveThumb(k, [{ ext: 'none', bytes: new Uint8Array(0) }]));
        } catch {
          known.set(k, { none: true });
        }
      }
      queued.delete(k);
      listeners.forEach((l) => l());
      await pause();
    }
  } finally {
    running = false;
  }
}

/** Queues thumbnails for these models (in this order) that aren't made yet. */
export function wantThumbs(models: ModelFile[]) {
  if (Platform.OS === 'web') return;
  for (const m of models) {
    const k = keyOf(m);
    if (queued.has(k) || cached(m)) continue;
    queued.add(k);
    queue.push(m);
  }
  void pump();
}

/** The model's thumbnail once it exists (undefined while it's being made). */
export function useThumb(m: ModelFile): ThumbFiles | undefined {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((x) => x + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return cached(m) ?? undefined;
}
