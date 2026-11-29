/** Which print notifications to send, saved on the phone. */
import { useSyncExternalStore } from 'react';

import type { EventKind } from '@/lib/bambu/printEvents';
import { prefs } from './storage';

const KEY = 'bamlan.notify.v1';

export interface NotifySettings {
  /** Stay connected to printers with a running print while BamLan is in the background. */
  background: boolean;
  /** A camera photo with "finished", "failed" and "first layer" notifications. */
  photo: boolean;
  /** Per event. 'lost' is "lost the connection during a print". */
  events: Record<EventKind | 'lost', boolean>;
  /** The "get notified" card on the printer screen was dismissed. */
  promptDismissed: boolean;
}

export const DEFAULT_NOTIFY: NotifySettings = {
  background: true,
  photo: true,
  events: { finished: true, failed: true, paused: true, attention: true, firstLayer: false, lost: true },
  promptDismissed: false,
};

let current: NotifySettings = DEFAULT_NOTIFY;
const listeners = new Set<() => void>();

export const getNotifySettings = () => current;

export function subscribeNotifySettings(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function setNotifySettings(patch: Partial<Omit<NotifySettings, 'events'>> & { events?: Partial<NotifySettings['events']> }) {
  current = { ...current, ...patch, events: { ...current.events, ...patch.events } };
  listeners.forEach((l) => l());
  void prefs.setItem(KEY, JSON.stringify(current)).catch(() => {});
}

export async function loadNotifySettings() {
  try {
    const raw = await prefs.getItem(KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as Partial<NotifySettings>;
    current = { ...DEFAULT_NOTIFY, ...saved, events: { ...DEFAULT_NOTIFY.events, ...saved.events } };
    listeners.forEach((l) => l());
  } catch {
    // defaults
  }
}

export function useNotifySettings(): NotifySettings {
  return useSyncExternalStore(subscribeNotifySettings, getNotifySettings, getNotifySettings);
}
