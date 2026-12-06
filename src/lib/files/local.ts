/**
 * Files on the phone: firmware downloads and copies of SD card files, both in
 * the app's cache folder (Android may clear it when storage runs low).
 * Web has no file system here; see local.web.ts.
 */
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { background } from '../../../modules/bamlan-background';
import { guessName } from '../printables';

export interface LocalFile {
  uri: string;
  name: string;
  size: number;
}

/** False on web, where nothing can be saved. */
export const canKeepFiles = true;

const asLocal = (f: File, name: string): LocalFile => ({ uri: f.uri, name, size: f.size });

function folder(...parts: string[]): Directory {
  const d = new Directory(Paths.cache, ...parts);
  d.create({ idempotent: true, intermediates: true });
  return d;
}

// ---------------------------------------------------------------------------
// Firmware

/**
 * Downloads a firmware package under its own file name. A finished download is
 * kept, so trying the copy to the card again doesn't download it again; any
 * older package is removed first.
 */
export async function downloadFirmware(
  url: string,
  name: string,
  onProgress: (bytes: number, total: number) => void,
  signal: AbortSignal,
): Promise<LocalFile> {
  const dir = folder('firmware');
  const target = new File(dir, name);
  if (target.exists && target.size > 0 && new File(dir, doneMarker(name, target.size)).exists) {
    onProgress(target.size, target.size);
    return asLocal(target, name);
  }
  // One package at a time: they are a few hundred megabytes each.
  dir.delete();
  folder('firmware');
  const task = File.createDownloadTask(url, target, {
    signal,
    onProgress: ({ bytesWritten, totalBytes }) => onProgress(bytesWritten, totalBytes),
  });
  const done = await task.downloadAsync();
  if (!done || signal.aborted) {
    if (target.exists) target.delete();
    throw new Error('Cancelled');
  }
  const file = new File(done.uri);
  if (!file.exists || file.size === 0) throw new Error('The download came back empty.');
  await new File(dir, doneMarker(name, file.size)).write('ok');
  return asLocal(file, name);
}

const doneMarker = (name: string, size: number) => `${name}.complete-${size}`;

// ---------------------------------------------------------------------------
// App updates

/** Removes app updates downloaded in-app by 1.1.5–1.1.8 (now Android's DownloadManager fetches them). */
export function clearAppUpdates() {
  try {
    const dir = new Directory(Paths.cache, 'update');
    if (dir.exists) dir.delete();
  } catch {
    // nothing to remove
  }
}

// ---------------------------------------------------------------------------
// 3D models (from Printables or picked from the phone) and sliced projects

export interface ModelFile extends LocalFile {
  /** When it was saved, ms. */
  added: number;
}

const MODEL_EXT = /\.(stl|3mf|obj|step|stp|gcode|bgcode|zip)$/i;
export const isModelName = (name: string) => MODEL_EXT.test(name);

const safeName = (name: string) => name.replace(/[^\w.()+ -]+/g, '_').slice(-120) || 'model';

/** Models are kept in the app's documents (not the cache), until the user deletes them. */
function modelsDir() {
  const d = new Directory(Paths.document, 'models');
  d.create({ idempotent: true, intermediates: true });
  return d;
}

/**
 * A model file name for these bytes: the name if it already ends in a model type, else
 * the type the first bytes show (3MF/ZIP, binary G-code, G-code, else STL); null for a
 * web page.
 */
export function modelName(name: string, head: Uint8Array): string | null {
  return isModelName(name) ? name : guessName(name, head);
}

/**
 * Files saved without a model extension (1.1.12–1.1.14 named picked files after their
 * content:// link, e.g. "msf_3A1000012345") get one, so the list shows them again.
 */
function repairNames(dir: Directory) {
  for (const e of dir.list()) {
    if (!(e instanceof File) || isModelName(e.name)) continue;
    try {
      const h = e.open(FileMode.ReadOnly);
      let head: Uint8Array;
      try {
        head = h.readBytesSync(Math.min(512, h.size ?? 512));
      } finally {
        h.close();
      }
      const name = modelName(e.name, head);
      if (name) e.moveSync(freeName(dir, safeName(name)));
      else e.delete();
    } catch {
      // leave it
    }
  }
}

export function listModels(): ModelFile[] {
  const dir = modelsDir();
  repairNames(dir);
  return dir
    .list()
    .filter((e): e is File => e instanceof File && isModelName(e.name))
    .map((f) => ({ uri: f.uri, name: f.name, size: f.size ?? 0, added: f.modificationTime ?? 0 }))
    .sort((a, b) => b.added - a.added);
}

/** Downloads a model into the models folder (a name taken already gets " (2)"). */
export async function downloadModel(
  url: string,
  name: string,
  headers?: Record<string, string>,
  /** Picks the final name from the first bytes; null = not a file (a web page): removed. */
  rename?: (name: string, head: Uint8Array) => string | null,
): Promise<ModelFile> {
  const target = freeName(modelsDir(), safeName(name));
  const f = await File.downloadFileAsync(url, target, headers ? { headers } : undefined);
  if (rename) {
    const bytes = await f.bytes();
    const final = rename(f.name, bytes.subarray(0, 512));
    if (!final) {
      f.delete();
      throw new Error('That link leads to a web page, not a file.');
    }
    if (final !== f.name) {
      f.delete();
      return saveModel(final, bytes);
    }
  }
  return { uri: f.uri, name: f.name, size: f.size ?? 0, added: Date.now() };
}

export async function saveModel(name: string, bytes: Uint8Array): Promise<ModelFile> {
  const target = freeName(modelsDir(), safeName(name));
  await target.write(bytes);
  return { uri: target.uri, name: target.name, size: bytes.length, added: Date.now() };
}

/** Lets the user pick a model from the phone's storage and keeps a copy. */
export async function pickModel(): Promise<ModelFile | null> {
  const r = await File.pickFileAsync();
  if (r.canceled || !r.result) return null;
  const f = r.result;
  const bytes = await f.bytes();
  // A picked file's link rarely ends in its name (content://…/document/msf%3A123).
  let shown = await background.contentName(f.uri);
  if (!shown) {
    try {
      shown = decodeURIComponent(f.name);
    } catch {
      shown = f.name;
    }
  }
  const name = modelName(shown.split(/[/:]/).pop() || 'model', bytes.subarray(0, 512));
  if (!name) throw new Error('That file is a web page, not a model.');
  return saveModel(name, bytes);
}

export function deleteModel(uri: string) {
  const f = new File(uri);
  if (f.exists) f.delete();
}

export async function readFileBase64(uri: string): Promise<string> {
  return new File(uri).base64();
}

export async function readFileBytes(uri: string): Promise<Uint8Array> {
  return new File(uri).bytes();
}

/** A sliced project, ready to copy to the printer (cache: it can be sliced again). */
export async function saveSliced(name: string, bytes: Uint8Array): Promise<LocalFile> {
  const dir = folder('sliced');
  const f = new File(dir, safeName(name));
  if (f.exists) f.delete();
  await f.write(bytes);
  return asLocal(f, f.name);
}

function freeName(dir: Directory, name: string): File {
  let f = new File(dir, name);
  const dot = name.toLowerCase().endsWith('.gcode.3mf') ? name.length - 10 : name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; f.exists && i < 100; i++) f = new File(dir, `${stem} (${i})${ext}`);
  return f;
}

/** Reads a local file in chunks, for uploading it to the printer. */
export function openReader(f: LocalFile, chunkSize = 128 * 1024) {
  const handle = new File(f.uri).open(FileMode.ReadOnly);
  const size = handle.size ?? f.size;
  let read = 0;
  let closed = false;
  return {
    size,
    next: async (): Promise<Uint8Array | null> => {
      if (closed || read >= size) return null;
      const bytes = await handle.readBytes(Math.min(chunkSize, size - read));
      if (!bytes.length) return null;
      read += bytes.length;
      return bytes;
    },
    close: () => {
      if (closed) return;
      closed = true;
      try {
        handle.close();
      } catch {
        // already closed
      }
    },
  };
}

/** The first bytes of a file (G-code thumbnails sit near the top). */
export async function readFileHead(uri: string, bytes: number): Promise<Uint8Array> {
  const handle = new File(uri).open(FileMode.ReadOnly);
  try {
    return await handle.readBytes(Math.min(bytes, handle.size ?? bytes));
  } finally {
    try {
      handle.close();
    } catch {
      // already closed
    }
  }
}

// ---------------------------------------------------------------------------
// Model thumbnails (cache): <key>.png / .jpg (the file's own picture), <key>.mask.png +
// <key>.shade.png (drawn by BamLan), <key>.none (no picture possible).

export type ThumbFiles = { image: string } | { mask: string; shade: string } | { none: true };

const THUMB_PARTS = ['png', 'jpg', 'mask.png', 'shade.png', 'none'] as const;

function thumbName(key: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  return `${key.replace(/[^\w.-]+/g, '_').slice(0, 40)}-${(h >>> 0).toString(16)}`;
}

/** What the cache has for this key, if anything. */
export function findThumb(key: string): ThumbFiles | null {
  const dir = folder('thumbs');
  const base = thumbName(key);
  const f = (ext: string) => new File(dir, `${base}.${ext}`);
  if (f('png').exists) return { image: f('png').uri };
  if (f('jpg').exists) return { image: f('jpg').uri };
  if (f('mask.png').exists && f('shade.png').exists) return { mask: f('mask.png').uri, shade: f('shade.png').uri };
  if (f('none').exists) return { none: true };
  return null;
}

/** Saves a thumbnail's parts (`ext` from THUMB_PARTS) and returns what findThumb would. */
export function saveThumb(key: string, parts: { ext: (typeof THUMB_PARTS)[number]; bytes: Uint8Array }[]): ThumbFiles {
  const dir = folder('thumbs');
  const base = thumbName(key);
  for (const ext of THUMB_PARTS) {
    const f = new File(dir, `${base}.${ext}`);
    if (f.exists) f.delete();
  }
  for (const p of parts) new File(dir, `${base}.${p.ext}`).writeSync(p.bytes);
  return findThumb(key) ?? { none: true };
}

// ---------------------------------------------------------------------------
// Copies of SD card files

function copyFile(printerId: string, remotePath: string) {
  const parts = remotePath.split('/').filter(Boolean);
  const name = parts.pop() ?? 'file';
  return { file: new File(folder('sd', printerId, ...parts), name), name };
}

/** A copy downloaded earlier, if it's complete. */
export function cachedCopy(printerId: string, remotePath: string, size: number): LocalFile | null {
  const { file, name } = copyFile(printerId, remotePath);
  return file.exists && file.size === size && size > 0 ? asLocal(file, name) : null;
}

/** A fresh, empty copy to stream a download into. */
export function newCopy(printerId: string, remotePath: string) {
  const { file, name } = copyFile(printerId, remotePath);
  if (file.exists) file.delete();
  file.writeSync(new Uint8Array(0));
  const handle = file.open(FileMode.WriteOnly);
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    try {
      handle.close();
    } catch {
      // already closed
    }
  };
  return {
    /** Call one write at a time; the FTPS download already does. */
    write: (chunk: Uint8Array) => handle.writeBytes(chunk),
    finish: (): LocalFile => {
      close();
      return asLocal(new File(file.uri), name);
    },
    discard: () => {
      close();
      if (file.exists) file.delete();
    },
  };
}

export function forgetCopy(printerId: string, remotePath: string) {
  const { file } = copyFile(printerId, remotePath);
  if (file.exists) file.delete();
}

// ---------------------------------------------------------------------------
// Handing files to other apps

/** Opens the file in an app that can show it. Resolves false if there is none. */
export async function openInApp(f: LocalFile, mimeType: string): Promise<boolean> {
  const file = new File(f.uri);
  if (!(await file.canPreview().catch(() => false))) return false;
  try {
    await file.preview({ mimeType, title: f.name });
    return true;
  } catch {
    return false;
  }
}

export async function share(f: LocalFile, mimeType: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing isn’t available on this phone.');
  await Sharing.shareAsync(f.uri, { mimeType, dialogTitle: f.name });
}

/**
 * A file for a notification photo, in the cache. `bytes` given: written now; otherwise
 * empty, for native code to fill. Returns its file:// uri. Old photos are replaced per key.
 */
export function snapshotFile(key: string, bytes?: Uint8Array): string {
  const dir = folder('snapshots');
  const file = new File(dir, `${key.replace(/[^\w.-]+/g, '_')}.jpg`);
  if (file.exists) file.delete();
  file.writeSync(bytes ?? new Uint8Array(0));
  return file.uri;
}
