/**
 * Slicing on the phone with Kiri:Moto (grid.space, MIT licence), for the A1 mini.
 *
 * The engine runs in a hidden WebView whose page has grid.space as its origin, so the
 * engine module and its workers load from grid.space (nothing is bundled into the APK).
 * The model and the slicing stay on the phone; the G-code comes back over postMessage.
 *
 * The start and end G-code here are our own, kept short and conservative: Bambu Studio's
 * and OrcaSlicer's printer profiles are AGPL, so nothing is copied from them. No tool
 * changes are emitted (a bare "T0" could make an AMS lite change spools).
 *
 * Pure (no React Native); `npm run test:slicer` checks the settings, and `checkGcode` is the
 * last line of defence before a file goes to the printer.
 */

export const KIRI_BASE_URL = 'https://grid.space/kiri/';

export type Material = 'PLA' | 'PETG';
export type Quality = 'fine' | 'standard' | 'draft';

export interface SliceOptions {
  material: Material;
  quality: Quality;
  /** Infill, 0..1. */
  infill: number;
  supports: boolean;
  /** A brim helps small or tall parts stick. */
  brim: boolean;
}

export const DEFAULT_SLICE: SliceOptions = { material: 'PLA', quality: 'standard', infill: 0.15, supports: false, brim: false };

/** The A1 mini's build volume, mm. */
export const A1MINI_BED = { x: 180, y: 180, z: 180 };

const MATERIAL: Record<Material, { nozzle: number; bed: number; fan: number; retract: number }> = {
  // Textured PEI plate temperatures.
  PLA: { nozzle: 220, bed: 65, fan: 255, retract: 0.8 },
  PETG: { nozzle: 245, bed: 70, fan: 120, retract: 1.0 },
};

const LAYER: Record<Quality, number> = { fine: 0.12, standard: 0.2, draft: 0.28 };

/**
 * Our A1 mini start G-code: heat, home (the nozzle touches the bed, so it's warm but not
 * dripping), wait for temperatures, a purge line along the front edge. Relative extrusion.
 */
export const A1MINI_START = [
  '; BamLan A1 mini start (Kiri:Moto, experimental)',
  '; total layer number: {layers}',
  'M73 P0',
  'G90',
  'M83',
  'M140 S{bed_temp}',
  'M104 S140',
  'M106 P1 S0',
  'G28',
  'M190 S{bed_temp}',
  'M109 S{temp}',
  'G1 Z5 F1200',
  'G1 X10 Y3 F6000',
  'G1 Z0.3 F600',
  'G1 X90 E6 F1200',
  'G1 Y4 F1200',
  'G1 X40 E2.5 F1500',
  'G1 Z1 F600',
];

/** End: heaters off, lift, part out of the way at the front, motors off. */
export const A1MINI_END = [
  '; BamLan A1 mini end',
  'G91',
  'G1 E-0.8 F1800',
  'G1 Z10 F1200',
  'G90',
  'M104 S0',
  'M140 S0',
  'M106 P1 S0',
  'G1 X5 Y170 F6000',
  'M84',
  'M73 P100',
];

/** Kiri's device profile for the A1 mini. */
export function a1MiniDevice() {
  return {
    mode: 'FDM',
    deviceName: 'Bambu Lab A1 mini (BamLan)',
    bedWidth: A1MINI_BED.x,
    bedDepth: A1MINI_BED.y,
    maxHeight: A1MINI_BED.z,
    bedHeight: 2.5,
    bedRound: false,
    bedBelt: false,
    originCenter: false,
    fwRetract: false,
    filamentSource: 'direct',
    extruders: [{ extFilament: 1.75, extNozzle: 0.4, extOffsetX: 0, extOffsetY: 0 }],
    gcodePre: [...A1MINI_START],
    gcodePost: [...A1MINI_END],
    gcodeFan: ['M106 P1 S{fan_speed}'],
    gcodeTrack: ['M73 P{progress}'],
    gcodeLayer: ['M73 L{layer}', 'M991 S0 P{layer}'],
    gcodeChange: [] as string[],
    gcodeFeature: [] as string[],
  };
}

/** Kiri's process settings for these options. Speeds are mm/s. */
export function processFor(o: SliceOptions) {
  const m = MATERIAL[o.material];
  const h = LAYER[o.quality];
  return {
    processName: `BamLan ${o.material} ${o.quality}`,
    sliceHeight: h,
    firstSliceHeight: 0.2,
    sliceShells: 2,
    sliceTopLayers: Math.max(3, Math.round(0.8 / h)),
    sliceBottomLayers: Math.max(3, Math.round(0.6 / h)),
    sliceFillSparse: Math.max(0, Math.min(1, o.infill)),
    sliceFillType: o.infill > 0 ? 'grid' : 'none',
    sliceShellOrder: 'in-out',
    sliceSupportType: o.supports ? 'automatic' : 'disabled',
    sliceSupportAngle: 50,
    sliceSupportDensity: 0.15,
    firstLayerBrim: o.brim ? 5 : 0,
    outputTemp: m.nozzle,
    firstLayerNozzleTemp: m.nozzle,
    outputBedTemp: m.bed,
    firstLayerBedTemp: m.bed,
    outputFanSpeed: m.fan,
    outputFanLayer: 1,
    firstLayerFanSpeed: 0,
    firstLayerRate: 30,
    firstLayerFillRate: 50,
    outputFeedrate: o.material === 'PETG' ? 80 : 120,
    outputFinishrate: o.material === 'PETG' ? 50 : 70,
    outputSeekrate: 200,
    outputMinLayerTime: 8,
    outputRetractDist: m.retract,
    outputRetractSpeed: 30,
    outputRetractWipe: 0,
    zHopDistance: 0.2,
    outputLayerRetract: true,
  };
}

/**
 * A problem that keeps a G-code file from going to the printer. Our own slices are held
 * to the bed exactly and may not change tools. Files from other slicers (`external`) may
 * move up to 30 mm past the bed (Bambu wipe and purge spots) and change AMS slots.
 */
export function checkGcode(gcode: string, bed = A1MINI_BED, external = false): string[] {
  const margin = external ? 30 : 1;
  const problems: string[] = [];
  let x = 0;
  let y = 0;
  let z = 0;
  let moves = 0;
  let absolute = true;
  let maxZ = 0;
  let outX = 0;
  let outY = 0;
  let tools = 0;
  let hot = 0;
  for (const raw of gcode.split('\n')) {
    const line = raw.split(';')[0].trim().toUpperCase();
    if (!line) continue;
    const code = line.split(/\s+/)[0];
    if (/^T\d+$/.test(code)) tools++;
    if (code === 'G90') absolute = true;
    if (code === 'G91') absolute = false;
    if (code === 'M104' || code === 'M109') {
      const s = /S(\d+(\.\d+)?)/.exec(line);
      if (s) hot = Math.max(hot, Number(s[1]));
    }
    if (code !== 'G0' && code !== 'G1') continue;
    const val = (axis: string) => {
      const m = new RegExp(`${axis}(-?\\d+(\\.\\d+)?)`).exec(line);
      return m ? Number(m[1]) : null;
    };
    const nx = val('X');
    const ny = val('Y');
    const nz = val('Z');
    if (absolute) {
      if (nx !== null) x = nx;
      if (ny !== null) y = ny;
      if (nz !== null) z = nz;
    } else {
      x += nx ?? 0;
      y += ny ?? 0;
      z += nz ?? 0;
    }
    if (nx !== null || ny !== null) moves++;
    if (x < -margin || x > bed.x + margin) outX++;
    if (y < -margin || y > bed.y + margin) outY++;
    maxZ = Math.max(maxZ, z);
  }
  if (!moves) problems.push('The G-code has no moves.');
  if (outX || outY) problems.push('Some moves are outside the printer’s bed. Was it sliced for another printer?');
  if (maxZ > bed.z + 1) problems.push('The part is taller than the printer can print.');
  if (tools && !external) problems.push('The G-code changes tools, which could make the AMS lite switch spools.');
  if (hot > 300) problems.push('A nozzle temperature above 300° is set.');
  return problems;
}

/**
 * The page the WebView loads (with KIRI_BASE_URL as its base, so the engine is
 * same-origin). Messages out: {t:'ready'}, {t:'progress', stage, pct}, {t:'gcode', gcode},
 * {t:'error', message}. In: window.bamlanSlice({stl (base64), device, process}).
 */
export function kiriPage(): string {
  return `<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module">
const post = (m) => {
  const s = JSON.stringify(m);
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s);
  else (window.__bamlan = window.__bamlan || []).push(m);
};
window.onerror = (msg) => post({ t: 'error', message: String(msg) });
let Engine;
try {
  ({ Engine } = await import('/lib/kiri/run/engine.js'));
} catch (e) {
  post({ t: 'error', message: 'Could not load the slicer: ' + (e && e.message || e) });
}
// One 0..1 progress for the whole job, posted at most every 150 ms (Kiri sends one
// message per layer and per G-code segment): model 2%, slicing to 55%, paths to 95%, export.
let last = { stage: '', pct: -1, t: 0 };
function progress(m) {
  if (!m || typeof m !== 'object') return;
  let stage, pct;
  if (m.loaded || m.parsed) { stage = 'model'; pct = 0.02; }
  else if (m.slice) { stage = 'slice'; pct = typeof m.slice.update === 'number' ? 0.03 + 0.52 * Math.min(1, m.slice.update) : last.pct; }
  else if (m.prepare) { stage = 'prepare'; pct = typeof m.prepare.update === 'number' ? 0.55 + 0.4 * Math.min(1, m.prepare.update) : last.pct; }
  else if (m.export) { stage = 'export'; pct = 0.96; }
  else return;
  const now = Date.now();
  if (stage === last.stage && (pct - last.pct < 0.01 || now - last.t < 150)) return;
  last = { stage, pct: Math.max(pct, last.pct), t: now };
  post({ t: 'progress', stage, pct: last.pct });
}
window.bamlanSlice = async (job) => {
  try {
    const bin = atob(job.stl);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    last = { stage: '', pct: -1, t: 0 };
    const eng = new Engine();
    eng.setListener(progress);
    await eng.parse(bytes.buffer);
    eng.setMode('FDM');
    eng.setDevice(job.device);
    eng.setProcess(job.process);
    await eng.slice();
    await eng.prepare();
    const gcode = await eng.export();
    post({ t: 'gcode', gcode });
  } catch (e) {
    post({ t: 'error', message: String(e && e.message || e) });
  }
};
if (Engine) post({ t: 'ready' });
</script></body></html>`;
}
