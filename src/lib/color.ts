/** Colour helpers for the filament colour picker. Hex is "#RRGGBB". */

export function normalizeHex(input: string): string | null {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(input.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return `#${h.toUpperCase()}`;
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = (normalizeHex(hex) ?? '#000000').slice(1);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const p = (v: number) =>
    Math.round(Math.max(0, Math.min(255, v)))
      .toString(16)
      .padStart(2, '0');
  return `#${p(r)}${p(g)}${p(b)}`.toUpperCase();
}

/** h 0..360, s and v 0..1. */
export function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const [r, g, b] = hexToRgb(hex).map((x) => x / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

export function hsvToHex(h: number, s: number, v: number): string {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

/** Common filament colours, light to dark within each hue. */
export const FILAMENT_PALETTE: { name: string; hex: string }[] = [
  { name: 'White', hex: '#FFFFFF' },
  { name: 'Ivory', hex: '#F2EBD8' },
  { name: 'Light grey', hex: '#C8CACC' },
  { name: 'Grey', hex: '#8A8D8F' },
  { name: 'Dark grey', hex: '#4A4C4E' },
  { name: 'Black', hex: '#101010' },
  { name: 'Yellow', hex: '#F5E12A' },
  { name: 'Gold', hex: '#D9A93F' },
  { name: 'Orange', hex: '#F2711C' },
  { name: 'Red', hex: '#C8202A' },
  { name: 'Dark red', hex: '#7A1420' },
  { name: 'Pink', hex: '#F28AB0' },
  { name: 'Magenta', hex: '#D0207F' },
  { name: 'Purple', hex: '#6A3FA8' },
  { name: 'Light blue', hex: '#7CC4F0' },
  { name: 'Blue', hex: '#1E5FC8' },
  { name: 'Navy', hex: '#14234F' },
  { name: 'Turquoise', hex: '#1FA7A0' },
  { name: 'Mint', hex: '#A8E2CC' },
  { name: 'Lime', hex: '#A9CF2E' },
  { name: 'Green', hex: '#1E9E4A' },
  { name: 'Sage', hex: '#9DAF8C' },
  { name: 'Dark green', hex: '#1F4A30' },
  { name: 'Beige', hex: '#D6BE98' },
  { name: 'Brown', hex: '#7A5034' },
];
