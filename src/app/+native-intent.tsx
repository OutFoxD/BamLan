/**
 * Links the system hands to the router. A file opened with BamLan arrives as a content://
 * (or file://) link, which isn't a route: start at the home screen (or stay where we are)
 * and let IncomingFiles open it. bamlan:// links (notifications) pass through.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  try {
    if (/^(content|file):/i.test(path)) return initial ? '/' : null;
    return path;
  } catch {
    return '/';
  }
}
