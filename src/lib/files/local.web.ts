/**
 * Web stub: the web build only runs the demo printer and can't save files.
 * Same exports as local.ts.
 */
export interface LocalFile {
  uri: string;
  name: string;
  size: number;
}

export const canKeepFiles = false;

const unsupported = () => new Error('Saving files needs the Android/iOS app');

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
  _remotePath: string,
): { write: (chunk: Uint8Array) => Promise<void>; finish: () => LocalFile; discard: () => void } {
  throw unsupported();
}

export function forgetCopy(_printerId: string, _remotePath: string) {}

export async function openInApp(_f: LocalFile, _mimeType: string): Promise<boolean> {
  return false;
}

export async function share(_f: LocalFile, _mimeType: string): Promise<void> {
  throw unsupported();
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
