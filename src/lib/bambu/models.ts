export type PrinterModel =
  'X1C' | 'X1' | 'X1E' | 'P1S' | 'P1P' | 'P2S' | 'A1' | 'A1MINI' | 'H2D' | 'H2S' | 'H2C' | 'OTHER';

export type CameraKind = 'rtsp' | 'jpeg' | 'none';
export type FanName = 'part' | 'aux' | 'chamber';

/**
 * What each model has. Sources: ha-bambulab's feature table (fans, chamber
 * sensor, chamber heater, camera type) and Bambu Lab's spec sheets (limits).
 */
export interface ModelInfo {
  id: PrinterModel;
  label: string;
  camera: CameraKind;
  /** Fans the app can control. A1 series and P1P only have the part fan. */
  fans: FanName[];
  /** Add-on fans: shown only once the printer reports them running. */
  optionalFans?: FanName[];
  /** Reports a chamber temperature. */
  chamberTemp: boolean;
  /** Max chamber heater temperature, 0 = no heater. */
  chamberHeaterMax: number;
  bedMax: number;
  nozzleMax: number;
  /** Has a closed chamber worth warming up. */
  enclosed: boolean;
  /** Bed moves in Y and the gantry in Z (A1 series): Z+ moves the nozzle up. */
  bedSlinger: boolean;
}

const ALL_FANS: FanName[] = ['part', 'aux', 'chamber'];

const m = (id: PrinterModel, label: string, camera: CameraKind, o: Partial<ModelInfo>): ModelInfo => ({
  id,
  label,
  camera,
  fans: ALL_FANS,
  chamberTemp: true,
  chamberHeaterMax: 0,
  bedMax: 110,
  nozzleMax: 300,
  enclosed: true,
  bedSlinger: false,
  ...o,
});

export const MODELS: ModelInfo[] = [
  m('X1C', 'X1 Carbon', 'rtsp', {}),
  m('X1', 'X1', 'rtsp', {}),
  m('X1E', 'X1E', 'rtsp', {
    chamberHeaterMax: 60,
    bedMax: 120,
    nozzleMax: 320,
  }),
  m('P1S', 'P1S', 'jpeg', { chamberTemp: false, bedMax: 100 }),
  m('P1P', 'P1P', 'jpeg', {
    fans: ['part'],
    optionalFans: ['aux', 'chamber'],
    chamberTemp: false,
    bedMax: 100,
    enclosed: false,
  }),
  m('P2S', 'P2S', 'rtsp', {}),
  m('A1', 'A1', 'jpeg', {
    fans: ['part'],
    chamberTemp: false,
    bedMax: 100,
    enclosed: false,
    bedSlinger: true,
  }),
  m('A1MINI', 'A1 mini', 'jpeg', {
    fans: ['part'],
    chamberTemp: false,
    bedMax: 80,
    enclosed: false,
    bedSlinger: true,
  }),
  m('H2D', 'H2D', 'rtsp', {
    chamberHeaterMax: 65,
    bedMax: 120,
    nozzleMax: 350,
  }),
  m('H2S', 'H2S', 'rtsp', {
    chamberHeaterMax: 65,
    bedMax: 120,
    nozzleMax: 350,
  }),
  m('H2C', 'H2C', 'rtsp', {
    chamberHeaterMax: 65,
    bedMax: 120,
    nozzleMax: 350,
  }),
  // Unknown model: show everything rather than hide something that exists.
  m('OTHER', 'Other', 'rtsp', {}),
];

export function modelInfo(id: PrinterModel | undefined): ModelInfo {
  return MODELS.find((m) => m.id === id) ?? MODELS[MODELS.length - 1];
}

/** Best-effort guess from the serial-number prefix. */
export function guessModelFromSerial(serial: string): PrinterModel | undefined {
  const s = serial.trim().toUpperCase();
  const prefixes: [string, PrinterModel][] = [
    ['00M', 'X1C'],
    ['00W', 'X1'],
    ['03W', 'X1E'],
    ['01P', 'P1S'],
    ['01S', 'P1P'],
    ['039', 'A1'],
    ['030', 'A1MINI'],
    ['094', 'H2D'],
  ];
  return prefixes.find(([p]) => s.startsWith(p))?.[1];
}

/**
 * The model from the serial number's first three characters, for printers whose
 * get_version reply has no product name (the A1 mini, for one).
 */
export function modelFromSerial(serial: string | undefined): PrinterModel | undefined {
  const prefix: Record<string, PrinterModel> = {
    '00M': 'X1C',
    '00W': 'X1',
    '03W': 'X1E',
    '01S': 'P1P',
    '01P': 'P1S',
    '030': 'A1MINI',
    '039': 'A1',
  };
  return prefix[(serial ?? '').trim().slice(0, 3).toUpperCase()];
}

/** Maps the "product_name" reported by get_version to our model id. */
export function modelFromProductName(name: string | undefined): PrinterModel | undefined {
  if (!name) return undefined;
  const map: Record<string, PrinterModel> = {
    'Bambu Lab X1-Carbon': 'X1C',
    'Bambu Lab X1 Carbon': 'X1C',
    'Bambu Lab X1': 'X1',
    'Bambu Lab X1E': 'X1E',
    'Bambu Lab P1S': 'P1S',
    'Bambu Lab P1P': 'P1P',
    'Bambu Lab P2S': 'P2S',
    'Bambu Lab A1': 'A1',
    'Bambu Lab A1 mini': 'A1MINI',
    'Bambu Lab H2D': 'H2D',
    'Bambu Lab H2D Pro': 'H2D',
    'Bambu Lab H2S': 'H2S',
    'Bambu Lab H2C': 'H2C',
  };
  return map[name.trim()];
}

/**
 * Model codes printers announce over SSDP (DevModel.bambu.com), from Bambu
 * Studio's resources/printers. Codes we have no screen support for still get
 * a readable name.
 */
const MODEL_CODES: Record<string, { model: PrinterModel; name: string }> = {
  'BL-P001': { model: 'X1C', name: 'X1 Carbon' },
  'BL-P002': { model: 'X1', name: 'X1' },
  C13: { model: 'X1E', name: 'X1E' },
  C11: { model: 'P1P', name: 'P1P' },
  C12: { model: 'P1S', name: 'P1S' },
  N1: { model: 'A1MINI', name: 'A1 mini' },
  N2S: { model: 'A1', name: 'A1' },
  N7: { model: 'P2S', name: 'P2S' },
  O1D: { model: 'H2D', name: 'H2D' },
  O1E: { model: 'H2D', name: 'H2D Pro' },
  O1S: { model: 'H2S', name: 'H2S' },
  O1C: { model: 'H2C', name: 'H2C' },
  O1C2: { model: 'H2C', name: 'H2C' },
  N6: { model: 'OTHER', name: 'X2D' },
  N9: { model: 'OTHER', name: 'A2L' },
  N10: { model: 'OTHER', name: 'H3C' },
  N11: { model: 'OTHER', name: 'P3C' },
};

export function modelFromCode(code: string): {
  model: PrinterModel;
  name: string;
} {
  const c = code.trim();
  if (MODEL_CODES[c]) return MODEL_CODES[c];
  // Older firmware announces e.g. "3DPrinter-X1-Carbon".
  if (/X1-?Carbon/i.test(c)) return MODEL_CODES['BL-P001'];
  if (/X1E/i.test(c)) return MODEL_CODES.C13;
  if (/X1/i.test(c)) return MODEL_CODES['BL-P002'];
  return { model: 'OTHER', name: c || 'Bambu Lab printer' };
}
