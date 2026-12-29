/**
 * Turns raw Bambu MQTT reports into a tidy, UI-friendly status object.
 *
 * X1 printers send full reports; P1/A1 send deltas. We keep one merged raw
 * object per printer and derive the normalized status from it.
 */

export type RawReport = Record<string, any>;

export type JobState = 'idle' | 'preparing' | 'printing' | 'paused' | 'finished' | 'failed' | 'unknown';

export interface Temp {
  temp: number;
  target: number;
}

export interface Tray {
  amsId: number;
  slot: number;
  empty: boolean;
  type: string;
  name: string;
  color: string; // #RRGGBB
  colors: string[];
  remain: number | null; // 0-100, null when unknown (non-RFID spool)
  active: boolean;
  /** Recommended nozzle range for this filament, from the AMS (0 when unknown). */
  nozzleMin: number;
  nozzleMax: number;
  /** The slicer's filament preset id ("GFL99"), sent back unchanged when editing the colour. */
  infoIdx: string;
  /** A Bambu spool whose RFID tag the AMS read: its settings come from the tag. */
  tagged: boolean;
}

export interface Activity {
  kind: 'load' | 'unload' | 'rfid' | 'calibration' | 'coldPull' | 'selfCheck';
  title: string;
  /** The step, from the AMS ("Heating the nozzle"). */
  step: string | null;
  /** The tray being loaded. */
  target: TrayRef | null;
}

/** Where a tray sits: an AMS unit and slot, or the external spool (amsId 255). */
export interface TrayRef {
  amsId: number;
  slot: number;
}

export interface AmsUnit {
  id: number;
  temp: number | null;
  humidity: number | null; // percent, newer firmware only
  trays: Tray[];
}

export interface HmsItem {
  code: string; // e.g. 0300_0100_0001_0007
  severity: number;
}

export interface PrinterStatus {
  state: JobState;
  rawState: string;
  stage: string | null;
  progress: number;
  remainingMin: number;
  layer: number;
  totalLayers: number;
  jobName: string;
  nozzle: Temp;
  bed: Temp;
  chamber: Temp | null;
  fans: { part: number; aux: number; chamber: number; heatbreak: number };
  speedLevel: number;
  speedPercent: number;
  light: boolean | null;
  ams: AmsUnit[];
  external: Tray | null;
  /** The tray the printer is about to load (`tray_tar`) and the one it had before (`tray_pre`). */
  trayTarget: TrayRef | null;
  trayPrevious: TrayRef | null;
  /**
   * The tray this job prints with, or last printed with once the printer unloaded it
   * (X1 printers pull the filament back at the end). Set by `jobFilament.ts`, which
   * remembers it across reports; normalize only guesses from this report.
   */
  jobTray: TrayRef | null;
  /** That tray's colour when it was last seen, for when the tray is gone or emptied. */
  jobFilament: string | null;
  /**
   * What the printer is busy with outside a print (loading filament after a finished job,
   * reading a spool's tag…). The job state stays on the last print meanwhile.
   */
  activity: Activity | null;
  hms: HmsItem[];
  printError: string | null;
  wifi: string | null;
  nozzleDiameter: string | null;
  nozzleType: string | null;
  sdcard: boolean | null;
  firmware: string | null;
  productName: string | null;
}

// ---------------------------------------------------------------------------
// Merging

function isObj(v: unknown): v is Record<string, any> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function idOf(v: unknown): string | undefined {
  if (isObj(v) && (typeof v.id === 'string' || typeof v.id === 'number')) return String(v.id);
  return undefined;
}

/**
 * Deep-merges a delta into the previous state.
 * Arrays of `{id: ...}` objects (AMS units, trays, extruders) merge by id —
 * except a bare `{id}` which means "slot is now empty" and replaces.
 * Every other array is replaced wholesale.
 */
export function mergeReport(prev: any, next: any): any {
  if (Array.isArray(next)) {
    if (!Array.isArray(prev) || next.length === 0 || !next.every((n) => idOf(n) !== undefined)) return next;
    const byId = new Map<string, any>();
    for (const p of prev) {
      const id = idOf(p);
      if (id !== undefined) byId.set(id, p);
    }
    const out = [...prev];
    for (const n of next) {
      const id = idOf(n)!;
      const idx = out.findIndex((p) => idOf(p) === id);
      const bare = Object.keys(n).length === 1;
      const merged = bare || !byId.has(id) ? n : mergeReport(byId.get(id), n);
      if (idx >= 0) out[idx] = merged;
      else out.push(merged);
    }
    return out;
  }
  if (isObj(next)) {
    if (!isObj(prev)) return next;
    const out: Record<string, any> = { ...prev };
    for (const k of Object.keys(next)) out[k] = mergeReport(prev[k], next[k]);
    return out;
  }
  return next;
}

// ---------------------------------------------------------------------------
// Normalizing

const num = (v: unknown, d = 0): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : d;
};

const fanPct = (v: unknown): number => {
  const n = num(v);
  if (!n) return 0;
  return Math.min(100, Math.ceil(((n / 15) * 100) / 10) * 10);
};

const hex4 = (n: number) => (n >>> 0).toString(16).toUpperCase().padStart(4, '0');

function packedTemp(v: unknown): Temp | null {
  if (typeof v !== 'number') return null;
  return { temp: v & 0xffff, target: (v >>> 16) & 0xffff };
}

function color(c: unknown): string {
  if (typeof c !== 'string' || c.length < 6) return '#000000';
  return '#' + c.slice(0, 6).toUpperCase();
}

const STAGES: Record<number, string> = {
  0: 'Printing',
  1: 'Auto bed leveling',
  2: 'Preheating heatbed',
  3: 'Vibration compensation',
  4: 'Changing filament',
  5: 'M400 pause',
  6: 'Paused: filament runout',
  7: 'Heating hotend',
  8: 'Calibrating extrusion',
  9: 'Scanning bed surface',
  10: 'Inspecting first layer',
  11: 'Identifying build plate',
  12: 'Calibrating micro lidar',
  13: 'Homing toolhead',
  14: 'Cleaning nozzle tip',
  15: 'Checking extruder temperature',
  16: 'Paused by user',
  17: 'Paused: front cover fell',
  18: 'Calibrating micro lidar',
  19: 'Calibrating extrusion flow',
  20: 'Paused: nozzle temperature malfunction',
  21: 'Paused: heatbed temperature malfunction',
  22: 'Unloading filament',
  23: 'Paused: skipped step',
  24: 'Loading filament',
  25: 'Calibrating motor noise',
  26: 'Paused: AMS lost',
  27: 'Paused: heatbreak fan too slow',
  28: 'Paused: chamber temperature error',
  29: 'Cooling chamber',
  30: 'Paused by G-code',
  31: 'Motor noise showoff',
  32: 'Paused: nozzle clumping detected',
  33: 'Paused: cutter error',
  34: 'Paused: first layer error',
  35: 'Paused: nozzle clog',
  40: 'High-temp bed leveling',
  41: 'Checking quick release',
  42: 'Checking door and cover',
  47: 'Bed leveling (phase 1)',
  48: 'Bed leveling (phase 2)',
  49: 'Heating chamber',
  50: 'Cooling heatbed',
  51: 'Printing calibration lines',
  52: 'Checking material',
  54: 'Waiting for heatbed',
  57: 'Measuring surface',
  58: 'Thermal preconditioning',
  69: 'Cooling nozzle',
  76: 'Pre-extrusion',
  77: 'Preparing AMS',
};

/** AMS filament-change steps (low byte of ams_status while the main state is 1). */
const CHANGE_STEPS: Record<number, string> = {
  2: 'Heating the nozzle',
  3: 'Cutting the filament',
  4: 'Pulling back the old filament',
  5: 'Pushing the new filament',
  6: 'Pushing the new filament',
  7: 'Purging the old filament',
  8: 'Checking the position',
  11: 'Checking the position',
};

/**
 * What the printer does outside a print. The AMS state says it best; the stage (22 / 24)
 * covers printers without an AMS, but only while the nozzle is heated for it, since
 * some firmware leaves the last stage standing after a print.
 */
function activityFrom(
  amsMain: number,
  amsSub: number,
  stg: number,
  nozzleHot: boolean,
  target: TrayRef | null,
): Activity | null {
  const loading = amsMain === 1 || (nozzleHot && (stg === 4 || stg === 22 || stg === 24));
  if (loading) {
    const unload = stg === 22 || (amsMain === 1 && !target && stg !== 24);
    return {
      kind: unload ? 'unload' : 'load',
      title: unload ? 'Unloading filament' : 'Loading filament',
      step: amsMain === 1 ? (CHANGE_STEPS[amsSub] ?? null) : null,
      target: unload ? null : target,
    };
  }
  const simple = (kind: Activity['kind'], title: string): Activity => ({ kind, title, step: null, target: null });
  if (amsMain === 2) return simple('rfid', 'Reading the spool’s tag');
  if (amsMain === 4) return simple('calibration', 'Calibrating the AMS');
  if (amsMain === 7) return simple('coldPull', 'Cold pull');
  if (amsMain === 0x10) return simple('selfCheck', 'AMS self-check');
  return null;
}

function jobState(gcodeState: string): JobState {
  switch (gcodeState) {
    case 'IDLE':
      return 'idle';
    case 'PREPARE':
    case 'SLICING':
    case 'INIT':
      return 'preparing';
    case 'RUNNING':
      return 'printing';
    case 'PAUSE':
      return 'paused';
    case 'FINISH':
      return 'finished';
    case 'FAILED':
      return 'failed';
    default:
      return 'unknown';
  }
}

/**
 * The printer's number for a tray (tray_now / tray_tar / tray_pre, ams_mapping, load
 * targets): AMS and AMS 2 Pro units 0–3 have four slots each (unit * 4 + slot), AMS HT
 * units are 128–135 with one slot (the unit's own id), 254 is the external spool.
 */
export function trayNumber(amsId: number, slot: number): number {
  if (amsId === 255) return 254;
  if (isAmsHt(amsId)) return amsId;
  return amsId * 4 + slot;
}

/** AMS HT units have ids 128–135 and one slot. */
export const isAmsHt = (amsId: number) => amsId >= 128 && amsId < 254;

/**
 * A unit's name: "AMS" / "AMS 2" for four-slot units, "AMS HT" / "AMS HT 2" for AMS HT
 * units. With the printer's units, numbers only show when there are several of a kind.
 */
export function amsName(amsId: number, units?: { id: number }[]): string {
  if (isAmsHt(amsId)) {
    const several = units ? units.filter((u) => isAmsHt(u.id)).length > 1 : amsId > 128;
    return several ? `AMS HT ${amsId - 127}` : 'AMS HT';
  }
  const several = units ? units.filter((u) => !isAmsHt(u.id)).length > 1 : true;
  return several ? `AMS ${amsId + 1}` : 'AMS';
}

/** Where a tray is, for people: "AMS 2, slot 3", "AMS HT", "External spool". */
export function trayPlace(t: { amsId: number; slot: number }, units?: { id: number }[]): string {
  if (t.amsId === 255) return 'External spool';
  if (isAmsHt(t.amsId)) return amsName(t.amsId, units);
  return `${amsName(t.amsId, units)}, slot ${t.slot + 1}`;
}

function trayFrom(raw: any, amsId: number, activeGlobal: number | null): Tray {
  const slot = num(raw?.id, 0);
  const type = typeof raw?.tray_type === 'string' ? raw.tray_type : '';
  const empty = !type;
  const remain = num(raw?.remain, -1);
  const colors = Array.isArray(raw?.cols) && raw.cols.length > 1 ? raw.cols.map(color) : [];
  const global = trayNumber(amsId, slot);
  return {
    amsId,
    slot,
    empty,
    type,
    name: (typeof raw?.tray_sub_brands === 'string' && raw.tray_sub_brands) || type,
    color: color(raw?.tray_color),
    colors,
    // External spools have no RFID; they report 0 or -1 → unknown.
    remain: empty || remain < 0 || (amsId === 255 && remain === 0) ? null : Math.min(100, remain),
    active: activeGlobal !== null && activeGlobal === global,
    nozzleMin: num(raw?.nozzle_temp_min),
    nozzleMax: num(raw?.nozzle_temp_max),
    infoIdx: typeof raw?.tray_info_idx === 'string' ? raw.tray_info_idx : '',
    tagged: [raw?.tray_uuid, raw?.tag_uid].some((v) => typeof v === 'string' && /[1-9A-F]/i.test(v)),
  };
}

export function normalize(raw: RawReport, version?: RawReport): PrinterStatus {
  const p: Record<string, any> = raw.print ?? {};
  const device: Record<string, any> = isObj(p.device) ? p.device : {};
  const rawState = typeof p.gcode_state === 'string' ? p.gcode_state : '';
  const state = jobState(rawState);

  // Temperatures: newer firmware packs current|target into device.*.info.temp
  const ext0 = Array.isArray(device.extruder?.info)
    ? device.extruder.info.find((e: any) => num(e?.id, -1) === 0)
    : undefined;
  const nozzle = packedTemp(ext0?.temp) ?? {
    temp: num(p.nozzle_temper),
    target: num(p.nozzle_target_temper),
  };
  const bed = packedTemp(device.bed?.info?.temp) ?? {
    temp: num(p.bed_temper),
    target: num(p.bed_target_temper),
  };
  const chamber =
    packedTemp(device.ctc?.info?.temp) ??
    (p.chamber_temper !== undefined ? { temp: num(p.chamber_temper), target: 0 } : null);

  // AMS
  const amsRoot = isObj(p.ams) ? p.ams : {};
  const trayNow = amsRoot.tray_now !== undefined ? num(amsRoot.tray_now, 255) : 255;
  const activeGlobal = trayNow === 255 ? null : trayNow;
  const ams: AmsUnit[] = (Array.isArray(amsRoot.ams) ? amsRoot.ams : []).map((u: any) => {
    const id = num(u?.id);
    const trays = (Array.isArray(u?.tray) ? u.tray : []).map((t: any) => trayFrom(t, id, activeGlobal));
    trays.sort((a: Tray, b: Tray) => a.slot - b.slot);
    return {
      id,
      // AMS lite has no sensors and reports 0.
      temp: u?.temp !== undefined && num(u.temp) > 0 ? num(u.temp) : null,
      humidity: u?.humidity_raw !== undefined && num(u.humidity_raw) > 0 ? num(u.humidity_raw) : null,
      trays,
    };
  });
  ams.sort((a, b) => a.id - b.id);
  const external = isObj(p.vt_tray) ? trayFrom({ ...p.vt_tray, id: 0 }, 255, activeGlobal) : null;
  const refAt = (raw: unknown): TrayRef | null => {
    const g = num(raw, 255);
    if (g === 255) return null;
    if (g === 254) return external && !external.empty ? { amsId: 255, slot: 0 } : null;
    const t = ams.flatMap((u) => u.trays).find((x) => trayNumber(x.amsId, x.slot) === g);
    return t && !t.empty ? { amsId: t.amsId, slot: t.slot } : null;
  };
  const trayTarget = refAt(amsRoot.tray_tar);
  const trayPrevious = refAt(amsRoot.tray_pre);
  // ams_status: the high byte is the AMS's main state, the low byte the step (ha-bambulab).
  const amsStatus = num(p.ams_status, 0);
  const nozzleHot = nozzle.target > 0;

  // Lights
  let light: boolean | null = null;
  if (Array.isArray(p.lights_report)) {
    const l = p.lights_report.find((x: any) => x?.node === 'chamber_light');
    if (l) light = l.mode === 'on' || l.mode === 'flashing';
  }

  // Errors
  const hms: HmsItem[] = (Array.isArray(p.hms) ? p.hms : []).map((h: any) => {
    const attr = num(h?.attr);
    const code = num(h?.code);
    return {
      code: `${hex4(attr >>> 16)}_${hex4(attr & 0xffff)}_${hex4(code >>> 16)}_${hex4(code & 0xffff)}`,
      severity: (code >>> 16) & 0xffff,
    };
  });
  const pe = num(p.print_error);
  const printError = pe ? `${hex4(pe >>> 16)}_${hex4(pe & 0xffff)}` : null;

  const stg = num(p.stg_cur, -1);
  const stage = state === 'idle' || stg < 0 || stg === 255 ? null : (STAGES[stg] ?? null);
  const activity = isActive(state)
    ? null
    : activityFrom((amsStatus >> 8) & 0xff, amsStatus & 0xff, stg, nozzleHot, trayTarget);

  // Firmware from get_version
  let firmware: string | null = null;
  let productName: string | null = null;
  const modules: any[] = Array.isArray(version?.info?.module) ? version!.info.module : [];
  const ota = modules.find((m) => m?.name === 'ota');
  if (ota) {
    firmware = typeof ota.sw_ver === 'string' ? ota.sw_ver : null;
    productName = typeof ota.product_name === 'string' && ota.product_name ? ota.product_name : null;
  }

  const jobName =
    (typeof p.subtask_name === 'string' && p.subtask_name) ||
    (typeof p.gcode_file === 'string' && p.gcode_file.split('/').pop()) ||
    '';

  return {
    state,
    rawState,
    stage,
    progress: Math.max(0, Math.min(100, num(p.mc_percent))),
    remainingMin: Math.max(0, num(p.mc_remaining_time)),
    layer: num(p.layer_num),
    totalLayers: num(p.total_layer_num),
    jobName,
    nozzle,
    bed,
    chamber,
    fans: {
      part: fanPct(p.cooling_fan_speed),
      aux: fanPct(p.big_fan1_speed),
      chamber: fanPct(p.big_fan2_speed),
      heatbreak: fanPct(p.heatbreak_fan_speed),
    },
    speedLevel: num(p.spd_lvl, 2),
    speedPercent: num(p.spd_mag, 100),
    light,
    ams,
    external,
    trayTarget,
    trayPrevious,
    jobTray: null,
    jobFilament: null,
    activity,
    hms,
    printError,
    wifi: typeof p.wifi_signal === 'string' ? p.wifi_signal : null,
    nozzleDiameter: p.nozzle_diameter != null ? String(p.nozzle_diameter) : null,
    nozzleType: typeof p.nozzle_type === 'string' ? p.nozzle_type : null,
    sdcard: typeof p.sdcard === 'boolean' ? p.sdcard : null,
    firmware,
    productName,
  };
}

/** The print error a printer reports after the user stopped the print. */
const CANCELLED = '0300_400C';

/** Whether the printer's error is about the job (otherwise it's about a load or the like). */
export function errorIsAboutJob(p: PrinterStatus): boolean {
  return isActive(p.state) || p.state === 'failed';
}

/**
 * Where to show the printer's error: with the job, in the alerts at the top, or not at
 * all because an HMS message of the same module (the AMS: "0700") already says it.
 */
export function printErrorPlace(p: PrinterStatus, hmsLevelOf: (code: string) => number): 'job' | 'alerts' | null {
  const e = p.printError;
  if (!e) return null;
  const module = e.slice(0, 4);
  if (p.hms.some((h) => h.code.startsWith(module) && hmsLevelOf(h.code) !== 4)) return null;
  if (!p.activity) return errorIsAboutJob(p) ? 'job' : 'alerts';
  // Busy with a load after a stopped print: "the task was cancelled" is old news then.
  return e === CANCELLED ? null : 'alerts';
}

export function isActive(s: JobState) {
  return s === 'printing' || s === 'paused' || s === 'preparing';
}

/** The tray at `ref`, if the printer still reports it. */
export function trayAt(p: PrinterStatus, ref: TrayRef | null): Tray | null {
  if (!ref) return null;
  if (ref.amsId === 255) return p.external;
  return p.ams.find((u) => u.id === ref.amsId)?.trays.find((t) => t.slot === ref.slot) ?? null;
}
