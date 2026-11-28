import { theme, THEMES, ThemeId } from '@/theme/tokens';
import { prefs } from './storage';

const KEY = 'ui.appearance';

/** Apply the saved theme. Call before the first render to avoid a flash of the default. */
export async function loadAppearance(): Promise<void> {
  try {
    const raw = await prefs.getItem(KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as { id?: ThemeId; filamentAccent?: boolean };
    theme.set({
      id: THEMES.some((t) => t.id === saved.id) ? saved.id : undefined,
      filamentAccent: typeof saved.filamentAccent === 'boolean' ? saved.filamentAccent : undefined,
    });
  } catch {
    // Keep the default theme.
  }
}

export function setAppearance(next: { id?: ThemeId; filamentAccent?: boolean }) {
  theme.set(next);
  void prefs.setItem(KEY, JSON.stringify({ id: theme.id, filamentAccent: theme.filamentAccent })).catch(() => {});
}
