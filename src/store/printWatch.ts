/**
 * Print notifications. Follows every real printer's reports, posts a notification for
 * events worth one (src/lib/bambu/printEvents.ts), with a camera photo where it helps.
 *
 * While a print runs, an Android foreground service ("Watching your print", with live
 * progress) keeps BamLan connected to that printer in the background; it ends with the
 * print. Without it Android freezes the app and nothing would arrive.
 */
import { AppState } from 'react-native';

import type { PrinterLink } from '@/lib/bambu/connection';
import {
  describeEvent,
  detectEvents,
  isJobActive,
  JobMemory,
  newMemory,
  PrintEvent,
  progressLine,
} from '@/lib/bambu/printEvents';
import type { PrinterStatus } from '@/lib/bambu/state';
import { SnapshotDeps, takeSnapshot } from '@/lib/camera/snapshot';
import { dbg } from '@/lib/debug';
import { snapshotFile } from '@/lib/files/local';
import { openTcp, openTls } from '@/lib/net/tls';
import { getNotifySettings, subscribeNotifySettings } from './notifySettings';
import { printers } from './printers';

import { background } from '../../modules/bamlan-background';

interface Watch {
  link: PrinterLink;
  unsub: () => void;
  prev: PrinterStatus | null;
  mem: JobMemory;
  /** A job runs, or just ended and its notification is still being made. */
  watching: boolean;
  pending: number;
  offlineSince: number | null;
  lostTimer?: ReturnType<typeof setTimeout>;
  giveUpTimer?: ReturnType<typeof setTimeout>;
  lostSent: boolean;
}

/** Offline this long during a print: say so. */
const LOST_AFTER_MS = 3 * 60_000;
/** Offline this long: stop watching (the printer is probably off). */
const GIVE_UP_AFTER_MS = 30 * 60_000;

const watches = new Map<string, Watch>();
let started = false;
let appActive = AppState.currentState === 'active';
let viewing: string | null = null;
let serviceOn = false;
let lastStartTry = 0;
let lastUpdateKey = '';
let lastUpdateAt = 0;

const snapshotDeps: SnapshotDeps = {
  openTls,
  open: (host, port, tls, timeoutMs) => (tls ? openTls(host, port, timeoutMs) : openTcp(host, port, timeoutMs)),
  file: snapshotFile,
  keyframeToJpeg: (b64, out) => background.keyframeToJpeg(b64, out),
};

const printerUrl = (id: string) => `bamlan://printer/${encodeURIComponent(id)}`;
const tag = (id: string, what: string) => `${id}:${what}`;

/** Call once the printers are loaded. */
export function startPrintWatch() {
  if (started) return;
  started = true;
  printers.keepInBackground = (id) => !!watches.get(id)?.watching && canWatchInBackground();
  printers.subscribe(sync);
  subscribeNotifySettings(refreshService);
  AppState.addEventListener('change', (s) => {
    appActive = s === 'active';
    if (appActive) refreshService();
  });
  sync();
}

/** The printer screen on show: its own events need no notification while it's open. */
export function setViewing(id: string | null) {
  viewing = id;
}

/** Re-check after the notification permission or settings changed. */
export function refreshPrintWatch() {
  refreshService();
}

function canWatchInBackground() {
  return getNotifySettings().background && background.available && background.notificationsEnabled();
}

function sync() {
  for (const [id, w] of watches) {
    if (printers.link(id) !== w.link) {
      w.unsub();
      clearTimeout(w.lostTimer);
      clearTimeout(w.giveUpTimer);
      watches.delete(id);
    }
  }
  for (const c of printers.getConfigs()) {
    if (c.demo || watches.has(c.id)) continue;
    const link = printers.link(c.id);
    if (!link) continue;
    const w: Watch = {
      link,
      unsub: () => {},
      prev: null,
      mem: newMemory(),
      watching: false,
      pending: 0,
      offlineSince: null,
      lostSent: false,
    };
    w.unsub = link.subscribe(() => onReport(c.id, w));
    watches.set(c.id, w);
    onReport(c.id, w);
  }
  refreshService();
}

function onReport(id: string, w: Watch) {
  const snap = w.link.getSnapshot();
  const p = snap.printer;

  if (snap.status === 'offline' && w.watching && w.offlineSince === null) {
    w.offlineSince = Date.now();
    w.lostTimer = setTimeout(() => lost(id, w), LOST_AFTER_MS);
    w.giveUpTimer = setTimeout(() => giveUp(id, w), GIVE_UP_AFTER_MS);
  } else if (snap.status === 'online' && w.offlineSince !== null) {
    clearTimeout(w.lostTimer);
    clearTimeout(w.giveUpTimer);
    w.offlineSince = null;
    if (w.lostSent) background.cancel(tag(id, 'lost'));
    w.lostSent = false;
  }

  if (snap.status !== 'online' || !p) {
    // Not watched: whatever happened while we were away is old news after reconnecting.
    if (!w.watching) w.prev = null;
    refreshService();
    return;
  }
  if (p === w.prev) return;

  const events = detectEvents(w.prev, p, w.mem);
  w.prev = p;
  if (isJobActive(p.state) && !w.watching) {
    w.watching = true;
    dbg('notify', `${w.link.config.name}: job running, watching it`);
  }
  for (const e of events) void notify(id, w, e);
  settle(id, w);
  refreshService();
}

/** Stops watching a printer whose job is over, once its notifications are out. */
function settle(id: string, w: Watch) {
  if (!w.watching || w.pending > 0 || isJobActive(w.link.getSnapshot().printer?.state)) return;
  w.watching = false;
  clearTimeout(w.lostTimer);
  clearTimeout(w.giveUpTimer);
  w.offlineSince = null;
  dbg('notify', `${w.link.config.name}: job over, done watching`);
  printers.release(id);
}

async function notify(id: string, w: Watch, e: PrintEvent) {
  const settings = getNotifySettings();
  const cfg = w.link.config;
  if (!settings.events[e.kind]) return;
  if (!background.notificationsEnabled()) return dbg('notify', `${cfg.name}: ${e.kind}, notifications are off`);
  if (appActive && viewing === id) return dbg('notify', `${cfg.name}: ${e.kind}, on screen already`);
  w.pending++;
  try {
    const model = cfg.model ?? w.link.getSnapshot().detectedModel ?? undefined;
    const d = describeEvent(e, cfg.name, model);
    const wantsPhoto =
      settings.photo && (e.kind === 'finished' || e.kind === 'firstLayer' || (e.kind === 'failed' && !e.cancelled));
    const image = wantsPhoto ? await takeSnapshot(cfg, model, `${cfg.id}-${e.kind}`, snapshotDeps) : null;
    if (e.kind === 'finished' || e.kind === 'failed')
      ['paused', 'attention', 'lost', 'firstLayer'].forEach((k) => background.cancel(tag(id, k)));
    background.post('events', tag(id, e.kind), {
      title: d.title,
      text: d.text,
      imagePath: image,
      url: printerUrl(id),
      error: d.error,
    });
    dbg('notify', `${cfg.name}: ${e.kind}${image ? ' with photo' : ''}`);
  } catch (err) {
    dbg('notify', `${cfg.name}: ${e.kind} failed: ${(err as Error).message}`);
  } finally {
    w.pending--;
    settle(id, w);
    refreshService();
  }
}

function lost(id: string, w: Watch) {
  if (w.offlineSince === null || !w.watching) return;
  if (!getNotifySettings().events.lost || !background.notificationsEnabled()) return;
  w.lostSent = true;
  const name = w.link.config.name;
  dbg('notify', `${name}: unreachable for ${Math.round((Date.now() - w.offlineSince) / 60000)} min during a print`);
  background.post('events', tag(id, 'lost'), {
    title: `Lost the connection to ${name}`,
    text: 'BamLan keeps trying for half an hour. The print carries on without the app.',
    url: printerUrl(id),
    error: true,
  });
}

/** Unreachable for half an hour: stop watching and let it disconnect in the background. */
function giveUp(id: string, w: Watch) {
  if (w.offlineSince === null || !w.watching) return;
  w.watching = false;
  w.offlineSince = null;
  w.prev = null;
  dbg('notify', `${w.link.config.name}: unreachable for 30 min, stopped watching`);
  printers.release(id);
  refreshService();
}

/**
 * A sample notification, to check how they look: from the first printer that's
 * connected, with a camera photo if photos are on. Resolves with what happened.
 */
export async function sendTestNotification(): Promise<string> {
  if (!background.available) return 'Notifications work in the Android app.';
  if (!background.notificationsEnabled()) return 'Notifications are off for BamLan.';
  const candidates = [...watches.values()].filter((w) => w.link.getSnapshot().status === 'online');
  const w = candidates.find((x) => x.watching) ?? candidates[0];
  const cfg = w?.link.config;
  let image: string | null = null;
  if (w && cfg && getNotifySettings().photo) {
    const model = cfg.model ?? w.link.getSnapshot().detectedModel ?? undefined;
    image = await takeSnapshot(cfg, model, `${cfg.id}-test`, snapshotDeps);
  }
  background.post('events', 'test', {
    title: cfg ? `${cfg.name}: this is a test` : 'BamLan: this is a test',
    text: 'Print notifications look like this one.',
    imagePath: image,
    url: cfg ? printerUrl(cfg.id) : undefined,
  });
  dbg('notify', `test notification${image ? ' with photo' : ''}${cfg ? ` from ${cfg.name}` : ''}`);
  if (!cfg) return 'Sent, without a photo: no printer is connected.';
  if (getNotifySettings().photo && !image) return `Sent, but no photo came from ${cfg.name}'s camera. The Debug log says why.`;
  return 'Sent.';
}

/** Starts, updates or stops the "watching" service to match the printers being watched. */
function refreshService() {
  const watched = [...watches.entries()].filter(([, w]) => w.watching);
  if (!watched.length || !canWatchInBackground()) {
    if (serviceOn) {
      background.stopService('monitor');
      serviceOn = false;
      lastUpdateKey = '';
      dbg('notify', 'stopped watching in the background');
    }
    return;
  }

  let title: string;
  let text: string;
  let progress: number;
  let url: string | undefined;
  if (watched.length === 1) {
    const [id, w] = watched[0];
    const p = w.link.getSnapshot().printer;
    title = `${w.link.config.name}: ${p?.jobName || 'printing'}`;
    text = w.offlineSince !== null ? 'Connection lost, trying again' : p ? progressLine(p) : 'Waiting for the printer';
    progress = p && p.state !== 'preparing' ? p.progress : -1;
    url = printerUrl(id);
  } else {
    title = `Watching ${watched.length} prints`;
    text = watched
      .map(([, w]) => {
        const p = w.link.getSnapshot().printer;
        return `${w.link.config.name} ${p ? `${Math.round(p.progress)}%` : '…'}`;
      })
      .join(', ');
    progress = -2;
  }

  if (!serviceOn) {
    // Android only lets a foreground service start while the app is on screen (or just left it).
    const now = Date.now();
    if (!appActive && now - lastStartTry < 60_000) return;
    lastStartTry = now;
    serviceOn = background.startService('monitor', title, text, url);
    dbg('notify', serviceOn ? `watching in the background: ${title}` : 'could not start watching (open BamLan once)');
    if (!serviceOn) return;
  }
  const key = `${title}|${text}|${Math.round(progress)}`;
  const now = Date.now();
  if (key === lastUpdateKey || now - lastUpdateAt < 3000) return;
  lastUpdateKey = key;
  lastUpdateAt = now;
  background.updateService('monitor', title, text, progress, url);
}
