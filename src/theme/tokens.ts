import { useSyncExternalStore } from 'react';
import { StyleSheet } from 'react-native';

/** Everything that changes between colour themes. */
export interface Palette {
  base: string;
  surface: string;
  raised: string;
  line: string;
  text: string;
  muted: string;
  faint: string;
  /** Default accent; the active filament colour replaces it unless turned off. */
  plate: string;
  /** Heating and warnings. */
  heat: string;
  paused: string;
  done: string;
  danger: string;
  /** Dark ink for light fills. */
  onAccent: string;
  /** Light ink for dark fills. */
  onDark: string;
  /** Status bar icons. */
  bar: 'light' | 'dark';
}

export type ThemeId = 'methane' | 'graphite' | 'lake' | 'paper';

export const THEMES: { id: ThemeId; name: string; note: string; palette: Palette }[] = [
  {
    id: 'methane',
    name: 'Methane',
    note: 'Night violet, cream, Saturn orange. From the “Catch the methane waves” shirt.',
    palette: {
      base: '#1B1A20',
      surface: '#24222B',
      raised: '#2F2C37',
      line: '#3E3A48',
      text: '#EFE6DA',
      muted: '#A9A2B3',
      faint: '#736D7F',
      plate: '#E8875A',
      heat: '#E9C46A',
      paused: '#A08BD0',
      done: '#52B3A2',
      danger: '#E06470',
      onAccent: '#1B1A20',
      onDark: '#EFE6DA',
      bar: 'light',
    },
  },
  {
    id: 'graphite',
    name: 'Graphite',
    note: 'Enclosure grey with a bronze build-plate accent.',
    palette: {
      base: '#1D2024',
      surface: '#25292E',
      raised: '#30353B',
      line: '#3A4047',
      text: '#ECE8E1',
      muted: '#9BA1A8',
      faint: '#6B727A',
      plate: '#C9A25E',
      heat: '#D9B262',
      paused: '#86B7E8',
      done: '#93C98F',
      danger: '#E8695C',
      onAccent: '#1D2024',
      onDark: '#ECE8E1',
      bar: 'light',
    },
  },
  {
    id: 'lake',
    name: 'Lake',
    note: 'Quiet blue-green dark with a single teal accent.',
    palette: {
      base: '#151B1D',
      surface: '#1D2528',
      raised: '#273134',
      line: '#344143',
      text: '#E4ECEA',
      muted: '#97A7A5',
      faint: '#62716F',
      plate: '#5BBFAE',
      heat: '#E2B65C',
      paused: '#8EA6DA',
      done: '#86C79A',
      danger: '#E26A60',
      onAccent: '#151B1D',
      onDark: '#E4ECEA',
      bar: 'light',
    },
  },
  {
    id: 'paper',
    name: 'Paper',
    note: 'Light cream for bright workshops, with an orange accent.',
    palette: {
      base: '#EFE8DE',
      surface: '#FAF6F0',
      raised: '#E6DED2',
      line: '#D5CBBD',
      text: '#26232C',
      muted: '#68626F',
      faint: '#9A939E',
      plate: '#C95A26',
      heat: '#A8740C',
      paused: '#6B55B5',
      done: '#23806F',
      danger: '#C33A4A',
      onAccent: '#26232C',
      onDark: '#FAF6F0',
      bar: 'dark',
    },
  },
];

export const DEFAULT_THEME: ThemeId = 'methane';

/**
 * The current colours. Mutated in place when the theme changes, so code that
 * reads `C.x` while rendering always gets the current value.
 */
export const C: Palette = { ...THEMES[0].palette };

export const F = {
  body: 'Barlow_400Regular',
  bodyMedium: 'Barlow_500Medium',
  bodySemi: 'Barlow_600SemiBold',
  cond: 'BarlowCondensed_500Medium',
  condSemi: 'BarlowCondensed_600SemiBold',
  condBold: 'BarlowCondensed_700Bold',
} as const;

/** Modular scale (1.25) on a 16 px body. */
export const T = {
  small: 13,
  body: 16,
  lead: 20,
  title: 25,
  display: 39,
  hero: 61,
} as const;

export const S = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 } as const;

export const R = { s: 6, m: 10, l: 16 } as const;

/** Relative luminance, used to keep filament colours readable on graphite. */
export function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrastOf = (a: string, b: string) => contrast(luminance(a), luminance(b));

/**
 * Accent for the current job: the active filament colour when that's turned on
 * and it stands out from the background, otherwise the theme's accent.
 */
export function accentFor(filament: string | null | undefined): string {
  return theme.filamentAccent ? readable(filament) : C.plate;
}

/** The colour itself if it stands out from the background, otherwise the theme accent. */
export function readable(color: string | null | undefined): string {
  if (!color || !/^#[0-9A-Fa-f]{6}$/.test(color)) return C.plate;
  return contrastOf(color, C.base) < 2 ? C.plate : color;
}

/** A colour swatch needs an outline when it nearly disappears into the panel behind it. */
export function needsEdge(color: string): boolean {
  return contrastOf(color, C.surface) < 1.5;
}

function contrast(a: number, b: number) {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Text colour to put on top of a given fill: whichever of the light or dark ink reads better. */
export function inkOn(fill: string): string {
  const l = luminance(fill);
  return contrast(l, luminance(C.onAccent)) >= contrast(l, luminance(C.onDark)) ? C.onAccent : C.onDark;
}

// ---------------------------------------------------------------------------
// Theme state

type Listener = () => void;
const listeners = new Set<Listener>();

export const theme = {
  id: DEFAULT_THEME as ThemeId,
  /** Controls take the loaded filament's colour. Off by default: the theme accent is calmer. */
  filamentAccent: false,
  /** Bumps on every change; styles and screens key off it. */
  version: 0,
  set(next: { id?: ThemeId; filamentAccent?: boolean }) {
    if (next.id) {
      const t = THEMES.find((x) => x.id === next.id);
      if (t) {
        Object.assign(C, t.palette);
        theme.id = t.id;
      }
    }
    if (next.filamentAccent !== undefined) theme.filamentAccent = next.filamentAccent;
    theme.version++;
    listeners.forEach((l) => l());
  },
  subscribe(l: Listener) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
};

/** Re-render when the theme changes. Screens call this; their children re-render with them. */
export function useTheme() {
  useSyncExternalStore(
    theme.subscribe,
    () => theme.version,
    () => theme.version,
  );
  return theme;
}

/**
 * Like StyleSheet.create, but rebuilt from the current colours after a theme
 * change. Read it while rendering, as you would a normal stylesheet.
 */
type Styles = Parameters<typeof StyleSheet.create>[0];

export function themedStyles<T extends Styles>(factory: () => T & Styles): Readonly<T> {
  let built = -1;
  let sheet = {} as Readonly<T>;
  return new Proxy({} as Readonly<T>, {
    get(_, key) {
      if (built !== theme.version) {
        sheet = StyleSheet.create(factory());
        built = theme.version;
      }
      return sheet[key as keyof T];
    },
  });
}
