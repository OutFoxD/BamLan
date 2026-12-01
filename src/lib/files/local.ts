/**
 * Files on the phone: firmware downloads and copies of SD card files, both in
 * the app's cache folder (Android may clear it when storage runs low).
 * Web has no file system here; see local.web.ts.
 */
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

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

/**
 * Downloads an app update (an APK of `size` bytes) as `name`. A complete earlier
 * download is reused; everything else in the folder (older updates, broken downloads)
 * is removed first.
 */
export async function downloadAppUpdate(
  url: string,
  name: string,
  size: number,
  onProgress: (bytes: number, total: number) => void,
  signal: AbortSignal,
): Promise<LocalFile> {
  const dir = folder('update');
  const target = new File(dir, name);
  if (target.exists && target.size === size) {
    onProgress(size, size);
    return asLocal(target, name);
  }
  dir.delete();
  folder('update');
  const task = File.createDownloadTask(url, target, {
    signal,
    onProgress: ({ bytesWritten, totalBytes }) => onProgress(bytesWritten, totalBytes > 0 ? totalBytes : size),
  });
  const done = await task.downloadAsync();
  if (!done || signal.aborted) {
    if (target.exists) target.delete();
    throw new Error('Cancelled');
  }
  const file = new File(done.uri);
  if (!file.exists || file.size !== size) {
    if (file.exists) file.delete();
    throw new Error('The download was incomplete.');
  }
  return asLocal(file, name);
}

/** Removes downloaded updates (after one was installed, or when updates are off). */
export function clearAppUpdates() {
  try {
    const dir = new Directory(Paths.cache, 'update');
    if (dir.exists) dir.delete();
  } catch {
    // nothing to remove
  }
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
