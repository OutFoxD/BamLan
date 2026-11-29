import Constants from 'expo-constants';

/** "1.1.1", from app.json (raised by `npm run bump` before every build). */
export const appVersion: string = Constants.expoConfig?.version ?? '?';

/** The git commit the app was built from, if known. */
export const appCommit: string | undefined = (Constants.expoConfig?.extra as { commit?: string } | undefined)?.commit;

/** "1.1.1 (cf9eb02)". */
export const versionLabel = appCommit ? `${appVersion} (${appCommit})` : appVersion;
