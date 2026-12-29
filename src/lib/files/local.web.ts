/**
 * Browser version (printers through the BamLan helper). Files from the SD card are kept in
 * memory and handed to the browser: opened in a tab (videos, pictures) or downloaded.
 * No models, firmware files or thumbnails here. Same exports as local.ts.
 */
export interface LocalFile {
  uri: string;
  name: string;
  size: number;
}

export const canKeepFiles = true;

const unsupported = () => new Error('This needs the BamLan app on a phone');

export async function downloadFirmware(
  _url: string,
  _name: string,
  _onProgress: (bytes: number, total: number) => void,
  _signal: AbortSignal,
): Promise<LocalFile> {
  throw unsupported();
}

export function clearAppUpdates() {}

export function openReader(
  _f: LocalFile,
  _chunkSize?: number,
): {
  size: number;
  next: () => Promise<Uint8Array | null>;
  close: () => void;
} {
  throw unsupported();
}

export function cachedCopy(_printerId: string, _remotePath: string, _size: number): LocalFile | null {
  return null;
}

export function newCopy(
  _printerId: string,
  remotePath: string,
): { write: (chunk: Uint8Array) => Promise<void>; finish: () => LocalFile; discard: () => void } {
  const parts: Uint8Array[] = [];
  let size = 0;
  return {
    write: async (chunk) => {
      parts.push(chunk.slice());
      size += chunk.length;
    },
    finish: () => ({
      uri: URL.createObjectURL(new Blob(parts as BlobPart[])),
      name: remotePath.split('/').pop() || 'file',
      size,
    }),
    discard: () => {
      parts.length = 0;
    },
  };
}

export function forgetCopy(_printerId: string, _remotePath: string) {}

/** Videos and pictures open in a new tab; anything else is downloaded (see share). */
export async function openInApp(f: LocalFile, mimeType: string): Promise<boolean> {
  if (!/^(video|image)\//.test(mimeType)) return false;
  const typed = await retype(f, mimeType);
  return !!window.open(typed, '_blank');
}

/** Downloads the file, as the browser does with any download. */
export async function share(f: LocalFile, mimeType: string): Promise<void> {
  const a = document.createElement('a');
  a.href = await retype(f, mimeType);
  a.download = f.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function retype(f: LocalFile, mimeType: string): Promise<string> {
  if (!f.uri.startsWith('blob:')) return f.uri;
  const blob = await (await fetch(f.uri)).blob();
  return URL.createObjectURL(new Blob([blob], { type: mimeType || 'application/octet-stream' }));
}

export function snapshotFile(_key: string, _bytes?: Uint8Array): string {
  throw unsupported();
}

export interface ModelFile extends LocalFile {
  added: number;
}
export const isModelName = (name: string) => /\.(stl|3mf|obj|step|stp|gcode|bgcode|zip)$/i.test(name);
export function listModels(): ModelFile[] {
  return [];
}
export async function downloadModel(
  _url: string,
  _name: string,
  _headers?: Record<string, string>,
  _rename?: (name: string, head: Uint8Array) => string | null,
): Promise<ModelFile> {
  throw unsupported();
}
export async function saveModel(_name: string, _bytes: Uint8Array): Promise<ModelFile> {
  throw unsupported();
}
export async function pickModel(): Promise<ModelFile | null> {
  throw unsupported();
}
export function deleteModel(_uri: string) {}
export async function readFileBase64(_uri: string): Promise<string> {
  throw unsupported();
}
export async function readFileBytes(_uri: string): Promise<Uint8Array> {
  throw unsupported();
}
export async function saveSliced(_name: string, _bytes: Uint8Array): Promise<LocalFile> {
  throw unsupported();
}

export function modelName(name: string, _head: Uint8Array): string | null {
  return name;
}
export async function readFileHead(_uri: string, _bytes: number): Promise<Uint8Array> {
  throw unsupported();
}
export type ThumbFiles = { image: string } | { mask: string; shade: string } | { none: true };
export function findThumb(_key: string): ThumbFiles | null {
  return null;
}
export function saveThumb(_key: string, _parts: { ext: string; bytes: Uint8Array }[]): ThumbFiles {
  return { none: true };
}
