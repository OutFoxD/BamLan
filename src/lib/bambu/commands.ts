/** MQTT request payloads understood by Bambu printers (LAN / developer mode). */

export type Command = Record<string, unknown>;

export const SPEED_LEVELS = [
  { level: 1, label: 'Silent', percent: 50 },
  { level: 2, label: 'Standard', percent: 100 },
  { level: 3, label: 'Sport', percent: 124 },
  { level: 4, label: 'Ludicrous', percent: 166 },
] as const;

export type SpeedLevel = 1 | 2 | 3 | 4;
export type FanId = 'part' | 'aux' | 'chamber';
export type HeaterId = 'nozzle' | 'bed' | 'chamber';

let seq = 1;
const nextSeq = () => String(seq++);

export const cmd = {
  pushAll: (): Command => ({ pushing: { sequence_id: nextSeq(), command: 'pushall' } }),
  getVersion: (): Command => ({ info: { sequence_id: nextSeq(), command: 'get_version' } }),

  pause: (): Command => ({ print: { sequence_id: nextSeq(), command: 'pause' } }),
  resume: (): Command => ({ print: { sequence_id: nextSeq(), command: 'resume' } }),
  stop: (): Command => ({ print: { sequence_id: nextSeq(), command: 'stop' } }),

  speed: (level: SpeedLevel): Command => ({
    print: { sequence_id: nextSeq(), command: 'print_speed', param: String(level) },
  }),

  light: (on: boolean, node: 'chamber_light' | 'chamber_light2' | 'work_light' = 'chamber_light'): Command => ({
    system: {
      sequence_id: nextSeq(),
      command: 'ledctrl',
      led_node: node,
      led_mode: on ? 'on' : 'off',
      led_on_time: 500,
      led_off_time: 500,
      loop_times: 0,
      interval_time: 0,
    },
  }),

  gcode: (lines: string): Command => ({
    print: { sequence_id: nextSeq(), command: 'gcode_line', param: lines.endsWith('\n') ? lines : lines + '\n' },
  }),
};

export function heaterGcode(heater: HeaterId, temp: number): string {
  const t = Math.max(0, Math.round(temp));
  if (heater === 'nozzle') return `M104 S${t}`;
  if (heater === 'bed') return `M140 S${t}`;
  return `M141 S${t}`;
}

/** Fan percent (0-100, 10% steps) → M106. P1 = part, P2 = aux, P3 = chamber. */
export function fanGcode(fan: FanId, percent: number): string {
  const p = Math.round(Math.min(100, Math.max(0, percent)) / 10) * 10;
  const port = fan === 'part' ? 'P1' : fan === 'aux' ? 'P2' : 'P3';
  return `M106 ${port} S${Math.ceil((255 * p) / 100)}`;
}

export type Axis = 'X' | 'Y' | 'Z';

/** Same sequence Bambu Studio sends for its jog buttons (relative move, soft-endstops respected). */
export function jogGcode(axis: Axis, mm: number): string {
  const feed = axis === 'Z' ? 900 : 3000;
  return `M211 S\nM211 X1 Y1 Z1\nM1002 push_ref_mode\nG91 \nG1 ${axis}${mm.toFixed(1)} F${feed}\nM1002 pop_ref_mode\nM211 R`;
}

export const HOME_GCODE = 'G28';

export function extrudeGcode(mm: number): string {
  return `M83 \nG0 E${mm.toFixed(1)} F900`;
}
