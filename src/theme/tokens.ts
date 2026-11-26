/**
 * BamLan visual tokens.
 * Graphite like a printer enclosure; the accent is the textured-PEI bronze of
 * the build plate, replaced by the active filament colour while printing.
 */
export const C = {
  base: '#1D2024', // enclosure graphite
  surface: '#25292E',
  raised: '#30353B',
  line: '#3A4047',
  text: '#ECE8E1', // natural PLA white
  muted: '#9BA1A8',
  faint: '#6B727A',
  plate: '#C9A25E', // textured PEI bronze
  paused: '#86B7E8',
  done: '#93C98F',
  danger: '#E8695C',
  onAccent: '#1D2024',
} as const;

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

/**
 * Accent for the current job: the active filament colour when it reads well on
 * the graphite background, otherwise the bronze plate colour.
 */
export function accentFor(filament: string | null | undefined): string {
  if (!filament || !/^#[0-9A-Fa-f]{6}$/.test(filament)) return C.plate;
  return luminance(filament) < 0.06 ? C.plate : filament;
}

/** Text colour to put on top of a given fill. */
export function inkOn(fill: string): string {
  return luminance(fill) > 0.35 ? C.onAccent : C.text;
}
