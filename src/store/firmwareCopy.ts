/**
 * Firmware copies to the SD card, one per printer, kept outside the Firmware
 * screen: leaving the screen or opening another printer doesn't stop a copy.
 * The phone stays awake while any copy runs.
 */
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useCallback, useSyncExternalStore } from 'react';

import type { PrinterLink } from '@/lib/bambu/connection';
import { fileNameFromUrl, firmwareKeyFor, Release, sdUpdateBlocker } from '@/lib/bambu/firmware';
import { modelInfo } from '@/lib/bambu/models';
import { sdErrorText } from '@/lib/bambu/sdcard';
import { dbg, dbgError } from '@/lib/debug';
import { downloadFirmware, LocalFile, openReader } from '@/lib/files/local';
import { formatBytes } from '@/lib/format';
import { FtpError } from '@/lib/net/ftps';
import { DEMO_FIRMWARE_BYTES } from '@/store/firmware';
import { sdCardFor } from '@/store/sdcard';

import { background } from '../../modules/bamlan-background';

const AWAKE_TAG = 'bamlan-firmware';
/** Room to leave on the card beyond the package itself. */
const SPARE_BYTES = 16 * 1024 * 1024;

export type Job =
  | { step: 'idle' }
  | { step: 'download'; bytes: number; total: number; version: string }
  | { step: 'copy'; bytes: number; total: number; version: string }
  | { step: 'check'; version: string }
  | { step: 'done'; name: string; demo: boolean; version: string }
  | { step: 'error'; message: string; version: string };

const IDLE: Job = { step: 'idle' };
const jobs = new Map<string, Job>();
const cancels = new Map<string, () => void>();
const listeners = new Set<() => void>();
let awake = false;

export const isBusy = (j: Job) => j.step === 'download' || j.step === 'copy' || j.step === 'check';

function set(id: string, job: Job) {
  if (job.step === 'idle') jobs.delete(id);
  else jobs.set(id, job);
  const anyBusy = [...jobs.values()].some(isBusy);
  if (anyBusy !== awake) {
    awake = anyBusy;
    if (anyBusy) activateKeepAwakeAsync(AWAKE_TAG).catch(() => {});
    else void Promise.resolve(deactivateKeepAwake(AWAKE_TAG)).catch(() => {});
  }
  listeners.forEach((l) => l());
}

export function getCopyJob(id: string): Job {
  return jobs.get(id) ?? IDLE;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** True while any printer's copy is downloading, copying or checking. */
export const anyCopyBusy = () => [...jobs.values()].some(isBusy);

export const subscribeCopyJobs = subscribe;

export function useCopyJob(id: string): Job {
  const get = useCallback(() => getCopyJob(id), [id]);
  return useSyncExternalStore(subscribe, get, get);
}

export function startCopy(link: PrinterLink, release: Release) {
  const id = link.config.id;
  if (isBusy(getCopyJob(id)) || !release.url) return;
  const ref: { current: (() => void) | null } = { current: null };
  let stopped = false;
  const cancel = () => {
    stopped = true;
    ref.current?.();
  };
  cancels.set(id, cancel);
  set(id, { step: 'download', bytes: 0, total: 0, version: release.version });
  const notice = noticeFor(id, link.config.name, release.version);
  void (async () => {
    // Android: a foreground service with a progress notification keeps the copy going when
    // the user switches apps (otherwise Android freezes BamLan and cuts its connections).
    await background.askForNotifications();
    if (stopped) return set(id, IDLE);
    notice.begin();
    await copyToCard(link, release, (j) => {
      set(id, j);
      notice.show(j);
    }, ref);
  })().finally(() => {
    notice.end(getCopyJob(id));
    if (cancels.get(id) === cancel) cancels.delete(id);
  });
}

/** Active copies share one foreground service; it stops when the last one ends. */
let serviceUsers = 0;

function noticeFor(id: string, printer: string, version: string) {
  const title = `Copying firmware ${version} to ${printer}`;
  let last = 0;
  let begun = false;
  return {
    begin() {
      begun = true;
      if (serviceUsers++ === 0 && !background.startService('transfer', title, 'Starting…'))
        dbg('firmware', 'background service refused: keep BamLan open during the copy');
    },
    show(j: Job) {
      if (!begun || !isBusy(j)) return;
      const now = Date.now();
      if (j.step !== 'check' && now - last < 1000) return;
      last = now;
      if (j.step === 'download')
        background.updateService('transfer', title, 'Downloading from Bambu Lab', j.total ? (j.bytes / j.total) * 100 : -1);
      else if (j.step === 'copy') background.updateService('transfer', title, 'Copying to the SD card', (j.bytes / j.total) * 100);
      else background.updateService('transfer', title, 'Checking the copy', -1);
    },
    end(j: Job) {
      if (!begun) return;
      begun = false;
      if (--serviceUsers === 0) background.stopService('transfer');
      if (j.step === 'done')
        background.post('transfers', `copy-${id}`, {
          title: `Firmware ${version} is on ${printer}’s SD card`,
          text: 'On the printer: Settings > Firmware > Update from SD card.',
          url: `bamlan://firmware?id=${encodeURIComponent(id)}`,
        });
      else if (j.step === 'error')
        background.post('transfers', `copy-${id}`, {
          title: `Firmware copy to ${printer} failed`,
          text: j.message,
          url: `bamlan://firmware?id=${encodeURIComponent(id)}`,
          error: true,
        });
    },
  };
}

export function cancelCopy(id: string) {
  cancels.get(id)?.();
}

/** Clears a finished or failed copy. */
export function resetCopy(id: string) {
  if (!isBusy(getCopyJob(id))) set(id, IDLE);
}

/** One line for the printer screen and the printer list (`short` for a row's value), or null. */
export function copySummary(job: Job, short = false): string | null {
  const pct = (b: number, t: number) => (t > 0 ? ` ${Math.floor((b / t) * 100)}%` : '');
  switch (job.step) {
    case 'download':
      return (short ? 'Downloading' : 'Downloading firmware') + pct(job.bytes, job.total);
    case 'copy':
      return (short ? 'Copying' : 'Copying firmware to the card') + pct(job.bytes, job.total);
    case 'check':
      return short ? 'Checking' : 'Checking the firmware copy';
    case 'done':
      return short ? 'On the card' : `Firmware ${job.version} is on the card`;
    case 'error':
      return short ? 'Copy failed' : 'Firmware copy failed';
    default:
      return null;
  }
}


/** Calls `fn` at most every `ms`, so progress doesn't re-render the screen hundreds of times. */
function every<A extends unknown[]>(ms: number, fn: (...a: A) => void) {
  let last = 0;
  return (...a: A) => {
    const now = Date.now();
    if (now - last < ms) return;
    last = now;
    fn(...a);
  };
}

const cancelled = () => new FtpError('Cancelled');

async function copyToCard(link: PrinterLink, release: Release, setJob: (j: Job) => void, cancelRef: { current: (() => void) | null }) {
  const sd = sdCardFor(link);
  const name = fileNameFromUrl(release.url!) ?? `firmware_${release.version}.zip`;
  const version = release.version;
  const abort = new AbortController();
  let copying = false;
  cancelRef.current = () => {
    abort.abort();
    sd.cancel();
  };
  const stillOk = () => {
    const s = link.getSnapshot();
    const p = s.printer;
    const model = modelInfo(link.config.model ?? s.detectedModel ?? undefined);
    return sdUpdateBlocker({
      key: firmwareKeyFor(model.id, p?.productName),
      // A permission prompt or a switch to another app pauses the printer connections for a
      // moment ('idle', then 'connecting'). Go by the last report then; only a printer that
      // couldn't be reached ('offline') blocks the copy.
      online: !!p && s.status !== 'offline',
      state: p?.state ?? null,
      sdcard: p?.sdcard ?? null,
      installed: p?.firmware ?? null,
    });
  };

  try {
    dbg('firmware', `update ${release.version} for ${link.config.model ?? 'unknown model'}: ${name}`);
    setJob({ step: 'download', bytes: 0, total: 0, version });
    const onDownload = every(150, (bytes: number, total: number) => setJob({ step: 'download', bytes, total, version }));
    let local: LocalFile | null = null;
    let size: number;
    if (sd.demo) {
      size = DEMO_FIRMWARE_BYTES;
      await pretend(size, onDownload, abort.signal);
    } else {
      local = await downloadFirmware(release.url!, name, onDownload, abort.signal);
      size = local.size;
    }
    dbg('firmware', `downloaded ${size} bytes`);
    if (abort.signal.aborted) throw cancelled();

    // A print may have started while we downloaded.
    const blocked = stillOk();
    if (blocked) {
      dbg('firmware', `blocked: ${blocked} (connection ${link.getSnapshot().status}, state ${link.getSnapshot().printer?.state ?? 'unknown'})`);
      throw new Error(blocked);
    }
    const free = await sd.freeSpace();
    if (free !== null && free < size + SPARE_BYTES)
      throw new Error(
        `Not enough room on the SD card: the package needs ${formatBytes(size)}, and ${formatBytes(free)} is free.`,
      );

    dbg('firmware', `copying to the card, ${free === null ? 'free space unknown' : `${free} bytes free`}`);
    setJob({ step: 'copy', bytes: 0, total: size, version });
    copying = true;
    const reader = local ? openReader(local) : demoReader(size);
    try {
      await sd.upload(
        '/' + name,
        reader.next,
        every(150, (bytes: number) => setJob({ step: 'copy', bytes, total: size, version })),
      );
    } finally {
      reader.close();
    }
    copying = false;

    dbg('firmware', 'copy finished, checking size on the card');
    setJob({ step: 'check', version });
    const onCard = (await sd.list('/')).find((e) => e.name === name && !e.isDir);
    if (!onCard || onCard.size !== size) throw new Error('The copy on the SD card is incomplete. Try again.');
    setJob({ step: 'done', name, demo: sd.demo, version });
  } catch (e) {
    dbgError('firmware', abort.signal.aborted ? 'copy cancelled' : 'update failed', e);
    // Don't leave half a package on the card for the printer to trip over.
    if (copying) void sd.delete('/' + name).catch(() => {});
    if (abort.signal.aborted) setJob({ step: 'idle' });
    else setJob({ step: 'error', message: e instanceof FtpError ? sdErrorText(e) : errorText(e), version });
  } finally {
    cancelRef.current = null;
  }
}

function errorText(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/broken pipe|connection reset|ECONNRESET|EPIPE|socket closed|software caused/i.test(msg))
    return 'The connection to the printer broke off. Try again, and keep the printer on and in reach of the Wi-Fi.';
  if (/network|failed to connect|unable to resolve|timeout/i.test(msg))
    return 'The download didn’t get through. Is the phone online?';
  return msg.endsWith('.') ? msg : `${msg}.`;
}

/** The demo's download: three seconds of progress. */
async function pretend(size: number, onProgress: (b: number, t: number) => void, signal: AbortSignal) {
  for (let i = 1; i <= 30; i++) {
    await new Promise((r) => setTimeout(r, 100));
    if (signal.aborted) throw cancelled();
    onProgress(Math.round((size * i) / 30), size);
  }
}

/** The demo's file: zeros, in 4 MB chunks. */
function demoReader(size: number) {
  const chunk = new Uint8Array(4 * 1024 * 1024);
  let sent = 0;
  return {
    next: async () => {
      if (sent >= size) return null;
      const n = Math.min(chunk.length, size - sent);
      sent += n;
      return n === chunk.length ? chunk : chunk.subarray(0, n);
    },
    close: () => {},
  };
}

