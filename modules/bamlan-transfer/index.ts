/**
 * Android foreground service for long transfers to a printer (see the Kotlin side).
 * On web and iOS there is no native module and these calls do nothing.
 */
import { requireOptionalNativeModule } from 'expo';
import { PermissionsAndroid, Platform } from 'react-native';

type Native = {
  start(title: string, text: string): boolean;
  update(title: string, text: string, progress: number): void;
  stop(title: string | null, text: string | null): void;
};

const native = requireOptionalNativeModule<Native>('BamlanTransfer');

export const backgroundTransfer = {
  available: !!native,

  /** Asks once for notifications (Android 13+), so the progress shows. Copies run either way. */
  async askForNotifications() {
    if (Platform.OS !== 'android' || Number(Platform.Version) < 33) return;
    try {
      await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    } catch {
      // not asked: the copy still runs
    }
  },

  start(title: string, text: string): boolean {
    try {
      return native?.start(title, text) ?? false;
    } catch {
      return false;
    }
  },

  /** `progress` 0..100, or -1 while it can't be measured. */
  update(title: string, text: string, progress: number) {
    try {
      native?.update(title, text, Math.round(progress));
    } catch {
      // the notification is a nicety
    }
  },

  /** Ends the service; with a title, leaves a notification saying how it went. */
  stop(title?: string, text?: string) {
    try {
      native?.stop(title ?? null, text ?? null);
    } catch {
      // nothing to stop
    }
  },
};
