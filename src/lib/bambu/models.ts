export type PrinterModel =
  | 'X1C'
  | 'X1'
  | 'X1E'
  | 'P1S'
  | 'P1P'
  | 'P2S'
  | 'A1'
  | 'A1MINI'
  | 'H2D'
  | 'H2S'
  | 'H2C'
  | 'OTHER';

export type CameraKind = 'rtsp' | 'jpeg' | 'none';

export interface ModelInfo {
  id: PrinterModel;
  label: string;
  camera: CameraKind;
  hasChamberTemp: boolean;
  hasChamberLight: boolean;
}

export const MODELS: ModelInfo[] = [
  { id: 'X1C', label: 'X1 Carbon', camera: 'rtsp', hasChamberTemp: true, hasChamberLight: true },
  { id: 'X1', label: 'X1', camera: 'rtsp', hasChamberTemp: true, hasChamberLight: true },
  { id: 'X1E', label: 'X1E', camera: 'rtsp', hasChamberTemp: true, hasChamberLight: true },
  { id: 'P1S', label: 'P1S', camera: 'jpeg', hasChamberTemp: false, hasChamberLight: true },
  { id: 'P1P', label: 'P1P', camera: 'jpeg', hasChamberTemp: false, hasChamberLight: true },
  { id: 'P2S', label: 'P2S', camera: 'rtsp', hasChamberTemp: true, hasChamberLight: true },
  { id: 'A1', label: 'A1', camera: 'jpeg', hasChamberTemp: false, hasChamberLight: true },
  { id: 'A1MINI', label: 'A1 mini', camera: 'jpeg', hasChamberTemp: false, hasChamberLight: true },
  { id: 'H2D', label: 'H2D', camera: 'rtsp', hasChamberTemp: true, hasChamberLight: true },
  { id: 'H2S', label: 'H2S', camera: 'rtsp', hasChamberTemp: true, hasChamberLight: true },
  { id: 'H2C', label: 'H2C', camera: 'rtsp', hasChamberTemp: true, hasChamberLight: true },
  { id: 'OTHER', label: 'Other', camera: 'rtsp', hasChamberTemp: true, hasChamberLight: true },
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
