/**
 * Firmware checks. The app only goes online for this when someone opens the
 * Firmware screen; the newest version found is remembered per model, so the
 * printer screen can show "update available" without going online itself.
 */
import { useEffect, useSyncExternalStore } from 'react';

import { FirmwareKey, historyUrl, parseReleaseHistory, Release } from '@/lib/bambu/firmware';
import { prefs } from './storage';

const KEY = 'bamlan.firmware.v1';

export interface KnownLatest {
  version: string;
  date: string | null;
  checkedAt: number;
}

let known: Record<string, KnownLatest> = {};
let loaded: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();

function emit() {
  version++;
  listeners.forEach((l) => l());
}

function load() {
  loaded ??= prefs
    .getItem(KEY)
    .then((raw) => {
      const saved = raw ? JSON.parse(raw) : {};
      if (saved && typeof saved === 'object') known = { ...saved, ...known };
    })
    .catch(() => {})
    .finally(emit);
  return loaded;
}

/** The demo printer keeps its pretend versions apart from real ones. */
export const cacheKey = (key: FirmwareKey, demo?: boolean) => (demo ? `demo:${key}` : key);

export function rememberLatest(cache: string, r: Pick<Release, 'version' | 'date'>) {
  known = { ...known, [cache]: { version: r.version, date: r.date, checkedAt: Date.now() } };
  emit();
  void prefs.setItem(KEY, JSON.stringify(known)).catch(() => {});
}

/** The newest version seen on the last check for this model, if any. */
export function useKnownLatest(cache: string | null): KnownLatest | null {
  useEffect(() => {
    void load();
  }, []);
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => version,
    () => version,
  );
  return cache ? (known[cache] ?? null) : null;
}

/** Newest versions from Bambu Lab's wiki. Throws when the page can't be fetched or read. */
export async function fetchReleaseHistory(key: FirmwareKey, signal: AbortSignal): Promise<Release[]> {
  const res = await fetch(historyUrl(key), { signal, headers: { Accept: 'text/html' } });
  if (!res.ok) throw new Error(`The wiki answered ${res.status}`);
  const releases = parseReleaseHistory(await res.text());
  if (!releases.length) throw new Error('No versions found on the wiki page');
  return releases;
}

// ---------------------------------------------------------------------------
// Demo

const DEMO_NOTES = `This is the demo printer, so these notes are made up. With a real printer, Bambu Lab's own release notes appear here.

• Quieter fans while the chamber warms up
• Better first-layer inspection on textured plates
• Fixes a rare stall when loading filament from the AMS`;

/** Pretend releases for the demo printer (it runs 01.09.01.00). */
export function demoReleases(): { wiki: Release[]; catalog: Release[] } {
  const latest: Release = {
    version: '01.10.00.00',
    date: '2026-11-03',
    url: 'https://demo.invalid/firmware/X1C_offline_demo_01.10.00.00.zip',
    notes: DEMO_NOTES,
  };
  const previous: Release = { version: '01.09.01.00', date: '2026-08-19', url: null, notes: null };
  return {
    wiki: [
      { ...latest, url: null, notes: null },
      { ...previous, url: null, notes: null },
    ],
    catalog: [latest, previous],
  };
}

export const DEMO_FIRMWARE_BYTES = 182 * 1024 * 1024;
