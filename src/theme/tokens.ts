/**
 * BamLan visual tokens, taken from a retro "Catch the methane waves" print:
 * a night sky with a purple cast, cream type, Saturn orange, lightning
 * yellow, methane-lake teal and violet mountains. The orange accent is
 * replaced by the active filament colour while printing.
 */
export const C = {
  base: '#1B1A20', // night behind the planet
  surface: '#25232E',
  raised: '#312E3C',
  line: '#423D50',
  text: '#F2E7DA', // shirt cream
  muted: '#ADA5B9',
  faint: '#757086',
  plate: '#F07935', // Saturn orange: the default accent
  heat: '#F4CB45', // lightning yellow: heating and warnings
  paused: '#A386DB', // violet mountains
  done: '#3DB7A2', // methane teal
  danger: '#EF5266',
  onAccent: '#1B1A20',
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

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Text colour to put on top of a given fill: whichever of cream or night reads better. */
export function inkOn(fill: string): string {
  const l = luminance(fill);
  return contrast(l, luminance(C.onAccent)) >= contrast(l, luminance(C.text)) ? C.onAccent : C.text;
}
