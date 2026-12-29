/** MQTT request payloads understood by Bambu printers (LAN / developer mode). */
import { isAmsHt, trayNumber } from './state';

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
  pushAll: (): Command => ({
    pushing: { sequence_id: nextSeq(), command: 'pushall' },
  }),
  getVersion: (): Command => ({
    info: { sequence_id: nextSeq(), command: 'get_version' },
  }),

  pause: (): Command => ({
    print: { sequence_id: nextSeq(), command: 'pause' },
  }),
  resume: (): Command => ({
    print: { sequence_id: nextSeq(), command: 'resume' },
  }),
  stop: (): Command => ({ print: { sequence_id: nextSeq(), command: 'stop' } }),

  /**
   * Answers the AMS while a filament load waits for the user, like Bambu Studio's load
   * prompt: "resume" = Retry, "done" = filament extruded, continue, "abort" = Stop.
   */
  amsControl: (param: 'resume' | 'done' | 'abort'): Command => ({
    print: { sequence_id: nextSeq(), command: 'ams_control', param },
  }),

  /**
   * Starts a sliced project (.gcode.3mf) from the SD card. A1 printers name the card in the
   * URL (file:///sdcard/…); X1 and P1 treat it as the root (ftp:///…). The G-code has no
   * calibration switches of its own, so the flags only matter for Bambu-sliced files.
   */
  projectFile: (fileName: string, title: string, sdcardInUrl: boolean, useAms = false): Command => ({
    print: {
      sequence_id: nextSeq(),
      command: 'project_file',
      param: 'Metadata/plate_1.gcode',
      project_id: '0',
      profile_id: '0',
      task_id: '0',
      subtask_id: '0',
      subtask_name: title,
      url: sdcardInUrl ? `file:///sdcard/${fileName}` : `ftp:///${fileName}`,
      md5: '',
      timelapse: false,
      bed_type: 'auto',
      bed_levelling: true,
      flow_cali: false,
      vibration_cali: false,
      layer_inspect: false,
      use_ams: useAms,
      ams_mapping: '',
    },
  }),

  /**
   * Clears the printer's error ("0700_8005"): the error itself, then the acknowledgment of
   * its dialog, without which the printer keeps waiting for one. Send both, in this order.
   */
  clearPrintError: (code: string): Command[] => {
    const n = parseInt(code.replace('_', ''), 16) || 0;
    return [
      { print: { sequence_id: nextSeq(), command: 'clean_print_error', subtask_id: '', print_error: n } },
      {
        system: {
          sequence_id: nextSeq(),
          command: 'uiop',
          name: 'print_error',
          action: 'close',
          source: 1,
          type: 'dialog',
          err: n.toString(16).toUpperCase().padStart(8, '0'),
        },
      },
    ];
  },

  speed: (level: SpeedLevel): Command => ({
    print: {
      sequence_id: nextSeq(),
      command: 'print_speed',
      param: String(level),
    },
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
    print: {
      sequence_id: nextSeq(),
      command: 'gcode_line',
      param: lines.endsWith('\n') ? lines : lines + '\n',
    },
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

// ---------------------------------------------------------------------------
// Filament

export interface FilamentPreset {
  name: string;
  nozzle: number;
  bed: number;
  /** Warps or smells without an enclosure; not offered on open printers. */
  enclosed?: boolean;
}

/** Common materials with typical temperatures (textured PEI plate). */
export const PRESETS: FilamentPreset[] = [
  { name: 'PLA', nozzle: 220, bed: 55 },
  { name: 'PETG', nozzle: 250, bed: 70 },
  { name: 'TPU', nozzle: 230, bed: 35 },
  { name: 'ABS', nozzle: 260, bed: 90, enclosed: true },
  { name: 'ASA', nozzle: 260, bed: 90, enclosed: true },
  { name: 'PC', nozzle: 270, bed: 110, enclosed: true },
  { name: 'PC-ABS', nozzle: 260, bed: 100, enclosed: true },
  { name: 'PA', nozzle: 280, bed: 100, enclosed: true },
];

export interface HeatLimits {
  enclosed: boolean;
  nozzleMax: number;
  bedMax: number;
}

/** Presets that suit this printer, clamped to its heater limits. */
export function presetsFor(m: HeatLimits): FilamentPreset[] {
  return PRESETS.filter((p) => m.enclosed || !p.enclosed).map((p) => ({
    ...p,
    nozzle: Math.min(p.nozzle, m.nozzleMax),
    bed: Math.min(p.bed, m.bedMax),
  }));
}

/** Nozzle temperature for a spool: middle of its own range, else the material preset. */
export function spoolNozzleTemp(
  spool: { type: string; nozzleMin: number; nozzleMax: number },
  nozzleMax = 300,
): number {
  const own = spool.nozzleMin > 0 && spool.nozzleMax >= spool.nozzleMin ? (spool.nozzleMin + spool.nozzleMax) / 2 : 0;
  const t = own || presetFor(spool.type)?.nozzle || 220;
  return Math.min(Math.round(t / 5) * 5, nozzleMax);
}

/** Materials that print like one of the presets. */
const ALIASES: Record<string, string> = { PAHT: 'PA', PCTG: 'PETG', PET: 'PETG' };

/** Preset matching a spool's material ("PLA-CF" → PLA, "PETG HF" → PETG, "PCTG" → PETG, not PC). */
export function presetFor(material: string): FilamentPreset | undefined {
  const t = material.toUpperCase().trim();
  // A preset name followed by the end or a non-letter: PA6-CF is PA, PCTG isn't PC.
  const head = (name: string) => t === name || (t.startsWith(name) && !/[A-Z]/.test(t[name.length]));
  const alias = Object.keys(ALIASES).find(head);
  const name = alias
    ? ALIASES[alias]
    : PRESETS.map((p) => p.name)
        .filter(head)
        .sort((a, b) => b.length - a.length)[0];
  return PRESETS.find((p) => p.name === name);
}

/**
 * Load from an AMS slot, or the external spool (amsId 255). The printer heats
 * to `nozzleTemp`, unloads whatever is in the toolhead and feeds the new one.
 */
export function loadFilament(amsId: number, slot: number, nozzleTemp: number, currentTemp = 0): Command {
  const ext = amsId === 255;
  return {
    print: {
      sequence_id: nextSeq(),
      command: 'ams_change_filament',
      ams_id: amsId,
      slot_id: ext || isAmsHt(amsId) ? 0 : slot,
      target: trayNumber(amsId, slot),
      curr_temp: Math.round(currentTemp),
      tar_temp: Math.round(nozzleTemp),
    },
  };
}

/** Pull the loaded filament out of the toolhead. */
export function unloadFilament(amsId: number, nozzleTemp: number, currentTemp = 0): Command {
  return {
    print: {
      sequence_id: nextSeq(),
      command: 'ams_change_filament',
      ams_id: amsId,
      slot_id: 255,
      target: 255,
      curr_temp: Math.round(currentTemp),
      tar_temp: Math.round(nozzleTemp),
    },
  };
}

// ---------------------------------------------------------------------------
// Warm-up and cool-down

/** How far below the nozzle the bed parks during chamber warm-up (mm). */
export const WARMUP_Z = 10;

export interface WarmupCaps {
  fans: string[];
  bedMax: number;
}

/**
 * Chamber warm-up for enclosed printers: hot bed, aux fan full to stir the
 * air, exhaust fan off, then home and raise the bed close to the top.
 */
export function chamberWarmupGcode(caps: WarmupCaps, bed = 110): string {
  const lines = [heaterGcode('bed', Math.min(bed, caps.bedMax))];
  if (caps.fans.includes('aux')) lines.push(fanGcode('aux', 100));
  if (caps.fans.includes('chamber')) lines.push(fanGcode('chamber', 0));
  lines.push(HOME_GCODE, 'G90', `G1 Z${WARMUP_Z} F600`);
  return lines.join('\n');
}

/** Every heater off; the aux fan too, since warm-up turned it on. */
export function cooldownGcode(caps: WarmupCaps & { chamberHeaterMax: number }): string {
  const lines = [heaterGcode('nozzle', 0), heaterGcode('bed', 0)];
  if (caps.chamberHeaterMax > 0) lines.push(heaterGcode('chamber', 0));
  if (caps.fans.includes('aux')) lines.push(fanGcode('aux', 0));
  return lines.join('\n');
}

/**
 * Sets the filament of an AMS slot or the external spool (amsId 255), as Bambu Studio does.
 * Pass the slot's current preset, type and temperatures to change only the colour.
 */
export function setTrayFilament(t: {
  amsId: number;
  slot: number;
  infoIdx: string;
  type: string;
  color: string; // #RRGGBB
  nozzleMin: number;
  nozzleMax: number;
}): Command {
  const ext = t.amsId === 255;
  return {
    print: {
      sequence_id: nextSeq(),
      command: 'ams_filament_setting',
      ams_id: t.amsId,
      tray_id: ext ? 254 : t.slot,
      // Bambu Studio sends slot_id 0 for the external spool; some printers hang without it.
      ...(ext ? { slot_id: 0 } : {}),
      tray_info_idx: t.infoIdx,
      tray_color: `${t.color.replace('#', '').toUpperCase()}FF`,
      nozzle_temp_min: t.nozzleMin,
      nozzle_temp_max: t.nozzleMax,
      tray_type: t.type,
    },
  };
}

