/**
 * "Holds" keep a control showing what you just set until the printer confirms
 * it, instead of flicking back when the next (stale) status report arrives.
 * If the printer never confirms, the hold expires and the real value shows.
 */
import type { FanId, SpeedLevel } from './commands';
import { SPEED_LEVELS } from './commands';
import type { PrinterStatus, Tray } from './state';

export interface Hold {
  /** One hold per key; a newer tap on the same control replaces the older hold. */
  key: string;
  apply: (s: PrinterStatus) => PrinterStatus;
  confirmed: (s: PrinterStatus) => boolean;
  ms?: number;
}

export const DEFAULT_HOLD_MS = 6000;

export const hold = {
  /** A new spool colour shows at once everywhere (swatches, progress column). */
  trayColor: (amsId: number, slot: number, color: string): Hold => {
    const c = color.toUpperCase();
    const paint = (t: Tray): Tray => (t.amsId === amsId && (amsId === 255 || t.slot === slot) ? { ...t, color: c } : t);
    return {
      key: `tray:${amsId}:${slot}`,
      apply: (s) => ({
        ...s,
        ams: s.ams.map((u) => ({ ...u, trays: u.trays.map(paint) })),
        external: s.external ? paint(s.external) : s.external,
      }),
      confirmed: (s) => {
        const t =
          amsId === 255 ? s.external : s.ams.find((u) => u.id === amsId)?.trays.find((x) => x.slot === slot);
        return t?.color.toUpperCase() === c;
      },
      ms: 15_000,
    };
  },

  light: (on: boolean): Hold => ({
    key: 'light',
    apply: (s) => ({ ...s, light: on }),
    confirmed: (s) => s.light === on,
  }),

  speed: (level: SpeedLevel): Hold => ({
    key: 'speed',
    apply: (s) => ({
      ...s,
      speedLevel: level,
      speedPercent: SPEED_LEVELS.find((l) => l.level === level)?.percent ?? s.speedPercent,
    }),
    confirmed: (s) => s.speedLevel === level,
  }),

  // Printers report fan speed in 1/15 steps, so allow one step of slack —
  // except for off, which must really read 0 (10% is not off).
  fan: (fan: FanId, percent: number): Hold => ({
    key: `fan:${fan}`,
    apply: (s) => ({ ...s, fans: { ...s.fans, [fan]: percent } }),
    confirmed: (s) => (percent === 0 ? s.fans[fan] === 0 : Math.abs(s.fans[fan] - percent) <= 10),
  }),

  target: (heater: 'nozzle' | 'bed', temp: number): Hold => ({
    key: `target:${heater}`,
    apply: (s) => ({ ...s, [heater]: { ...s[heater], target: temp } }),
    confirmed: (s) => Math.abs(s[heater].target - temp) < 1,
  }),

  state: (state: PrinterStatus['state'], ms = 8000): Hold => ({
    key: 'state',
    apply: (s) => ({ ...s, state }),
    confirmed: (s) => s.state === state,
    ms,
  }),
};
