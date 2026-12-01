/**
 * App updates, for builds from GitHub only (`extra.selfUpdate`, set by BAMLAN_SELF_UPDATE
 * in eas.json's preview profile; Play Store builds have neither the flag nor the install
 * permission).
 *
 * On start, and when the app comes back after CHECK_EVERY, it asks GitHub for the newest
 * release. A newer APK is downloaded and handed to Android's installer as soon as the app
 * is on screen and no firmware copy is running; Android asks the user to confirm.
 */
import Constants from 'expo-constants';
import { useSyncExternalStore } from 'react';
import { Alert, AppState, Platform } from 'react-native';

import { appVersion } from '@/lib/appVersion';
import { dbg, dbgError, describeError } from '@/lib/debug';
import { clearAppUpdates, downloadAppUpdate } from '@/lib/files/local';
import { AppUpdate, GitHubRelease, pickUpdate, RELEASES_API } from '@/lib/update/releases';
import { anyCopyBusy, subscribeCopyJobs } from '@/store/firmwareCopy';

import { background } from '../../modules/bamlan-background';
import { prefs } from './storage';

const KEY = 'bamlan.update.v1';
const CHECK_EVERY = 6 * 60 * 60 * 1000;
const FETCH_MS = 15_000;
/** If Android's installer never reports back, offer the install again after this. */
const INSTALL_STALE_MS = 2 * 60 * 1000;

/** This build can update itself from GitHub. */
export const selfUpdating =
  Platform.OS === 'android' &&
  background.available &&
  (Constants.expoConfig?.extra as { selfUpdate?: boolean } | undefined)?.selfUpdate === true;

export type UpdateState =
  | { step: 'idle' }
  | { step: 'checking' }
  | { step: 'current'; checkedAt: number }
  | { step: 'downloading'; update: AppUpdate; bytes: number; total: number }
  /** Downloaded, waiting to install (app not on screen, a copy running, or the user said not now). */
  | { step: 'ready'; update: AppUpdate; path: string }
  /** Downloaded, but Android doesn't let BamLan install apps yet. */
  | { step: 'permission'; update: AppUpdate; path: string }
  | { step: 'installing'; update: AppUpdate; path: string }
  | { step: 'error'; message: string; update?: AppUpdate };

export interface UpdateSettings {
  /** Check on start and install by itself. */
  auto: boolean;
  lastCheck: number;
}

let state: UpdateState = { step: 'idle' };
let settings: UpdateSettings = { auto: true, lastCheck: 0 };
const listeners = new Set<() => void>();
let started = false;
/** Install as soon as it can, without a tap (cleared when the user cancels Android's screen). */
let autoInstall = false;
/** The "allow installing" question was asked in this run of the app. */
let askedPermission = false;
let abort: AbortController | null = null;
let staleTimer: ReturnType<typeof setTimeout> | null = null;

function set(s: UpdateState) {
  state = s;
  listeners.forEach((l) => l());
}

function saveSettings(patch: Partial<UpdateSettings>) {
  settings = { ...settings, ...patch };
  listeners.forEach((l) => l());
  void prefs.setItem(KEY, JSON.stringify(settings)).catch(() => {});
}

export const getUpdateState = () => state;
export const getUpdateSettings = () => settings;

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useAppUpdate(): UpdateState {
  return useSyncExternalStore(subscribe, getUpdateState, getUpdateState);
}

export function useUpdateSettings(): UpdateSettings {
  return useSyncExternalStore(subscribe, getUpdateSettings, getUpdateSettings);
}

export function setAutoUpdate(auto: boolean) {
  saveSettings({ auto });
  if (auto) void checkForUpdate();
}

/** Once, after the app has loaded. */
export async function startAppUpdates() {
  if (!selfUpdating || started) return;
  started = true;
  try {
    const raw = await prefs.getItem(KEY);
    if (raw) settings = { ...settings, ...(JSON.parse(raw) as Partial<UpdateSettings>) };
  } catch {
    // defaults
  }
  AppState.addEventListener('change', (s) => {
    if (s !== 'active') return;
    background.continueInstall();
    if (state.step === 'permission' && background.canInstallPackages()) void install(state);
    else if (state.step === 'ready') maybeInstall();
    else if (settings.auto && Date.now() - settings.lastCheck > CHECK_EVERY) void checkForUpdate();
  });
  subscribeCopyJobs(() => {
    if (state.step === 'ready' && autoInstall && !anyCopyBusy()) maybeInstall();
  });
  dbg('update', `version ${appVersion}, automatic updates ${settings.auto ? 'on' : 'off'}`);
  if (settings.auto) void checkForUpdate();
}

const busy = () =>
  state.step === 'checking' || state.step === 'downloading' || state.step === 'installing';

/** Asks GitHub for a newer version and downloads it. `manual`: the user tapped "Check now". */
export async function checkForUpdate(manual = false) {
  if (!selfUpdating || busy()) return;
  const before = state;
  set({ step: 'checking' });
  let update: AppUpdate | null;
  try {
    update = pickUpdate(await fetchReleases(), appVersion);
  } catch (e) {
    dbgError('update', 'check', e);
    // A failed automatic check stays quiet; keep what was there.
    if (manual) set({ step: 'error', message: checkErrorText(e) });
    else set(before.step === 'checking' ? { step: 'idle' } : before);
    return;
  }
  const checkedAt = Date.now();
  saveSettings({ lastCheck: checkedAt });
  if (!update) {
    dbg('update', `${appVersion} is the newest`);
    clearAppUpdates();
    set({ step: 'current', checkedAt });
    return;
  }
  dbg('update', `found ${update.version} (${update.size} bytes${update.sha256 ? ', sha256' : ''})`);
  // A tap on "Check now" installs too, even with automatic updates off.
  autoInstall = manual || settings.auto;
  await download(update);
}

async function fetchReleases(): Promise<GitHubRelease[]> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_MS);
  try {
    const res = await fetch(RELEASES_API, {
      signal: ctl.signal,
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (res.status === 403 || res.status === 429) throw new Error('rate limited');
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const json = (await res.json()) as unknown;
    if (!Array.isArray(json)) throw new Error('GitHub sent no release list');
    return json as GitHubRelease[];
  } finally {
    clearTimeout(timer);
  }
}

function checkErrorText(e: unknown): string {
  const text = describeError(e);
  if (/rate limited/.test(text)) return 'GitHub is limiting requests from this network. Try again in an hour.';
  if (/GitHub/.test(text)) return `Couldn’t read the releases: ${text}.`;
  return 'Couldn’t reach GitHub. Is the phone online?';
}

async function download(update: AppUpdate) {
  abort = new AbortController();
  set({ step: 'downloading', update, bytes: 0, total: update.size });
  let last = 0;
  try {
    const file = await downloadAppUpdate(
      update.url,
      `bamlan-${update.version}.apk`,
      update.size,
      (bytes, total) => {
        const now = Date.now();
        if (now - last < 200 && bytes < total) return;
        last = now;
        set({ step: 'downloading', update, bytes, total });
      },
      abort.signal,
    );
    dbg('update', `downloaded ${update.version}`);
    set({ step: 'ready', update, path: file.uri });
    maybeInstall();
  } catch (e) {
    dbgError('update', 'download', e);
    set({
      step: 'error',
      update,
      message: abort.signal.aborted ? 'The download was stopped.' : 'The download didn’t get through. Try again.',
    });
  } finally {
    abort = null;
  }
}

/** Installs a downloaded update when nothing stands in the way. */
function maybeInstall() {
  if (state.step !== 'ready' || !autoInstall) return;
  if (AppState.currentState !== 'active') return dbg('update', 'install waits for the app to be on screen');
  if (anyCopyBusy()) return dbg('update', 'install waits for the firmware copy');
  void install(state);
}

/** "Install" in Settings. */
export function installNow() {
  if (state.step !== 'ready' && state.step !== 'permission') return;
  autoInstall = true;
  if (anyCopyBusy()) {
    Alert.alert('A firmware copy is running', 'Installing the update closes BamLan and would stop it. It installs once the copy is done.');
    return;
  }
  void install(state, true);
}

async function install(s: { update: AppUpdate; path: string }, fromTap = false) {
  const { update, path } = s;
  if (!background.canInstallPackages()) {
    set({ step: 'permission', update, path });
    dbg('update', 'needs the "install unknown apps" permission');
    if (fromTap || !askedPermission) {
      askedPermission = true;
      askPermission(update.version);
    }
    return;
  }
  set({ step: 'installing', update, path });
  if (staleTimer) clearTimeout(staleTimer);
  staleTimer = setTimeout(() => {
    if (state.step === 'installing') set({ step: 'ready', update, path });
  }, INSTALL_STALE_MS);
  dbg('update', `installing ${update.version}`);
  const r = await background.installApk(path, update.sha256);
  if (staleTimer) clearTimeout(staleTimer);
  if (r.ok) {
    set({ step: 'current', checkedAt: Date.now() });
  } else if (r.cancelled) {
    dbg('update', 'install cancelled');
    autoInstall = false;
    set({ step: 'ready', update, path });
  } else {
    dbg('update', `install failed: ${r.message}`);
    autoInstall = false;
    set({ step: 'error', update, message: r.message });
  }
}

function askPermission(version: string) {
  Alert.alert(
    `Update to BamLan ${version}?`,
    'To install its own updates, BamLan needs your OK in Android’s settings. Turn on “Allow from this source”, then come back.',
    [
      { text: 'Not now', style: 'cancel', onPress: () => (autoInstall = false) },
      { text: 'Open settings', onPress: () => background.openInstallSettings() },
    ],
  );
}

/** "Allow installing updates" in Settings. */
export function openInstallPermission() {
  autoInstall = true;
  background.openInstallSettings();
}
