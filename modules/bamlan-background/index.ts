/**
 * Background work on Android (see the Kotlin side): foreground services for a firmware
 * copy and for watching prints, print notifications, and a camera still for them.
 * On web and iOS there is no native module and these calls do nothing.
 */
import { requireOptionalNativeModule } from 'expo';
import { AppRegistry, PermissionsAndroid, Platform } from 'react-native';

type ServiceKind = 'transfer' | 'monitor';

type Native = {
  startService(kind: ServiceKind, title: string, text: string, url: string | null): boolean;
  updateService(kind: ServiceKind, title: string, text: string, progress: number, url: string | null): void;
  stopService(kind: ServiceKind): void;
  isServiceRunning(kind: ServiceKind): boolean;
  post(
    channel: 'events' | 'transfers',
    tag: string,
    title: string,
    text: string,
    imagePath: string | null,
    url: string | null,
    error: boolean,
  ): void;
  cancel(tag: string): void;
  notificationsEnabled(): boolean;
  keyframeToJpeg(base64: string, outPath: string): Promise<boolean>;
  sampleColor(path: string, x: number, y: number, radius: number): Promise<string | null>;
  dominantColors(path: string, count: number): Promise<string[]>;
  canInstallPackages(): boolean;
  openInstallSettings(): void;
  installApk(path: string, sha256: string | null): Promise<string>;
  continueInstall(): boolean;
  startUpdateDownload(url: string, fileName: string, title: string): number;
  updateDownloadStatus(id: number): DownloadStatus;
  cancelUpdateDownload(id: number): void;
  clearUpdateFiles(): void;
  attachWebView(viewTag: number, frameScript: string | null): Promise<string>;
  addListener(event: 'onWebDownload', fn: (d: WebDownload) => void): { remove(): void };
  addListener(event: 'onIncomingFile', fn: () => void): { remove(): void };
  takeIncomingFile(): Promise<IncomingFile | null>;
  contentName(uri: string): Promise<string | null>;
};

/** A file another app opened with or shared to BamLan, copied into the app's cache. */
export interface IncomingFile {
  /** file:// in cache/incoming. */
  uri: string;
  name: string;
  size: number;
  mime: string;
}

/** A download a WebView started (a file link, or a file the page built), see attachWebView. */
export interface WebDownload {
  /** https:, blob: or data:. */
  url: string;
  /** Android's guess from the URL, Content-Disposition and type. */
  name: string;
  contentDisposition: string;
  mimetype: string;
  /** -1 if unknown. */
  length: number;
  userAgent: string;
  /** The WebView's cookies for that URL (https only). */
  cookie: string | null;
}

/** An update download run by Android's DownloadManager. */
export interface DownloadStatus {
  status: 'pending' | 'running' | 'paused' | 'done' | 'failed' | 'missing';
  bytes?: number;
  /** -1 while unknown. */
  total?: number;
  /** DownloadManager's reason code, when paused or failed. */
  reason?: number;
  /** file:// URI of the finished download. */
  path?: string | null;
}

/** How an app update install ended. */
export type InstallResult = { ok: true } | { ok: false; cancelled: boolean; message: string };

const native = requireOptionalNativeModule<Native>('BamlanBackground');

// While a service runs, this task keeps React Native's timers going in the background
// (the native side starts and ends it; it never finishes on its own).
if (native) AppRegistry.registerHeadlessTask('BamlanKeepAlive', () => () => new Promise<void>(() => {}));

const quiet = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

export const background = {
  available: !!native,

  notificationsEnabled(): boolean {
    return quiet(() => native?.notificationsEnabled() ?? false, false);
  },

  /** Asks for notifications (Android 13+). Resolves with whether they're allowed now. */
  async askForNotifications(): Promise<boolean> {
    if (!native) return false;
    if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
      try {
        await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      } catch {
        // not asked
      }
    }
    return this.notificationsEnabled();
  },

  startService(kind: ServiceKind, title: string, text: string, url?: string): boolean {
    return quiet(() => native?.startService(kind, title, text, url ?? null) ?? false, false);
  },

  /** `progress` 0..100, -1 while it can't be measured, -2 for no bar. */
  updateService(kind: ServiceKind, title: string, text: string, progress: number, url?: string) {
    quiet(() => native?.updateService(kind, title, text, Math.round(progress), url ?? null), undefined);
  },

  stopService(kind: ServiceKind) {
    quiet(() => native?.stopService(kind), undefined);
  },

  isServiceRunning(kind: ServiceKind): boolean {
    return quiet(() => native?.isServiceRunning(kind) ?? false, false);
  },

  /** A dismissable notification; the same tag replaces an earlier one. */
  post(
    channel: 'events' | 'transfers',
    tag: string,
    n: { title: string; text: string; imagePath?: string | null; url?: string; error?: boolean },
  ) {
    quiet(
      () => native?.post(channel, tag, n.title, n.text, n.imagePath ?? null, n.url ?? null, !!n.error),
      undefined,
    );
  },

  cancel(tag: string) {
    quiet(() => native?.cancel(tag), undefined);
  },

  /** Decodes one H.264 keyframe (Annex-B) into a JPEG at `outPath`. */
  async keyframeToJpeg(base64: string, outPath: string): Promise<boolean> {
    if (!native) return false;
    try {
      return await native.keyframeToJpeg(base64, outPath);
    } catch {
      return false;
    }
  },

  /** Average colour around (x, y), both 0..1 of the picture, as "#RRGGBB". */
  async sampleColor(path: string, x: number, y: number, radius = 0.015): Promise<string | null> {
    if (!native) return null;
    try {
      return await native.sampleColor(path, x, y, radius);
    } catch {
      return null;
    }
  },

  /** The picture's main colours, likeliest filament first. */
  async dominantColors(path: string, count = 6): Promise<string[]> {
    if (!native) return [];
    try {
      return await native.dominantColors(path, count);
    } catch {
      return [];
    }
  },

  // App updates. Only builds from GitHub have the install permission; see src/store/appUpdate.ts.

  /** Whether Android lets BamLan install apps ("Install unknown apps"). */
  canInstallPackages(): boolean {
    return quiet(() => native?.canInstallPackages() ?? false, false);
  },

  /** Opens BamLan's "Install unknown apps" switch in Android's settings. */
  openInstallSettings() {
    quiet(() => native?.openInstallSettings(), undefined);
  },

  /**
   * Hands a downloaded APK to Android's installer, which asks the user to confirm.
   * A successful update ends this process, so `ok: true` is rarely seen.
   */
  async installApk(path: string, sha256?: string): Promise<InstallResult> {
    if (!native) return { ok: false, cancelled: false, message: 'Updates install in the Android app.' };
    try {
      const r = await native.installApk(path, sha256 ?? null);
      if (r === 'installed') return { ok: true };
      if (r === 'cancelled') return { ok: false, cancelled: true, message: 'The update was cancelled.' };
      return { ok: false, cancelled: false, message: r.replace(/^failed: /, '') };
    } catch (e) {
      return { ok: false, cancelled: false, message: e instanceof Error ? e.message : String(e) };
    }
  },

  /**
   * Downloads an update with Android's DownloadManager, which keeps going in the background
   * and shows its progress in a notification. Returns its id; throws if it can't start.
   */
  /**
   * Android: the WebView whose events carry viewTag (nativeEvent.target) reports its
   * downloads to onWebDownload instead of saving them to the phone's Downloads, and runs
   * frameScript at document start in every frame (where the WebView can). Returns what it
   * did, for the debug log.
   */
  async attachWebView(viewTag: number, frameScript: string | null): Promise<string> {
    if (!native) return 'no native module';
    try {
      return await native.attachWebView(viewTag, frameScript);
    } catch (e) {
      return `failed: ${e instanceof Error ? e.message : String(e)}`;
    }
  },

  /** Android: the file BamLan was opened with or that was shared to it, once; else null. */
  async takeIncomingFile(): Promise<IncomingFile | null> {
    if (!native) return null;
    return native.takeIncomingFile();
  },

  /** Android: called when a file is opened with BamLan while it runs; take it with takeIncomingFile. */
  onIncomingFile(fn: () => void): () => void {
    if (!native) return () => {};
    const sub = native.addListener('onIncomingFile', fn);
    return () => sub.remove();
  },

  /** Android: the display name of a content:// file, if its app says. */
  async contentName(uri: string): Promise<string | null> {
    if (!native || !uri.startsWith('content:')) return null;
    try {
      return await native.contentName(uri);
    } catch {
      return null;
    }
  },

  onWebDownload(fn: (d: WebDownload) => void): () => void {
    if (!native) return () => {};
    const sub = native.addListener('onWebDownload', fn);
    return () => sub.remove();
  },

  startUpdateDownload(url: string, fileName: string, title: string): number {
    if (!native) throw new Error('Updates download in the Android app.');
    return native.startUpdateDownload(url, fileName, title);
  },

  updateDownloadStatus(id: number): DownloadStatus {
    return quiet(() => native?.updateDownloadStatus(id) ?? { status: 'missing' as const }, { status: 'missing' as const });
  },

  cancelUpdateDownload(id: number) {
    quiet(() => native?.cancelUpdateDownload(id), undefined);
  },

  /** Removes downloaded updates. */
  clearUpdateFiles() {
    quiet(() => native?.clearUpdateFiles(), undefined);
  },

  /** Shows Android's install screen if it arrived while the app was in the background. */
  continueInstall(): boolean {
    return quiet(() => native?.continueInstall() ?? false, false);
  },
};
