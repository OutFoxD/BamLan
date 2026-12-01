/**
 * Packs G-code as a Bambu ".gcode.3mf": A1 printers only start sliced projects
 * (MQTT project_file), not plain .gcode files. The package holds the G-code as
 * Metadata/plate_1.gcode with its MD5, a minimal 3MF model, and slice_info.config with
 * the printer model, so the printer shows what it prints. Pure; `npm run test:slicer`.
 */
import { strToU8, unzipSync, zipSync } from 'fflate';

import { md5Hex } from './md5';

/** Bambu's model codes, as in slice_info.config. */
export const PRINTER_MODEL_ID = { A1MINI: 'N1', A1: 'N2S', P1S: 'C12', P1P: 'C11', X1C: 'BL-P001' } as const;

export interface PackInfo {
  title: string;
  printerModelId: string;
  /** Print time estimate, seconds. */
  seconds?: number;
  /** Filament used, metres. */
  filamentM?: number;
  nozzle?: number;
  filamentType?: string;
  filamentColor?: string;
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
 <Default Extension="gcode" ContentType="text/x.gcode"/>
 <Default Extension="png" ContentType="image/png"/>
</Types>`;

const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;

const MODEL = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
 <metadata name="Application">BamLan</metadata>
 <resources/>
 <build/>
</model>`;

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);

function sliceInfo(i: PackInfo): string {
  const meta = (k: string, v: string | number) => `    <metadata key="${k}" value="${esc(String(v))}"/>`;
  const weight = i.filamentM ? (i.filamentM * 2.98).toFixed(2) : '0'; // 1.75 mm PLA: about 2.98 g/m
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<config>',
    '  <header>',
    '    <header_item key="X-BBL-Client-Type" value="slicer"/>',
    '    <header_item key="X-BBL-Client-Version" value="BamLan"/>',
    '  </header>',
    '  <plate>',
    meta('index', 1),
    meta('printer_model_id', i.printerModelId),
    meta('nozzle_diameters', i.nozzle ?? 0.4),
    meta('prediction', Math.round(i.seconds ?? 0)),
    meta('weight', weight),
    meta('outside', 'false'),
    meta('support_used', 'false'),
    meta('label_object_enabled', 'false'),
    `    <filament id="1" type="${esc(i.filamentType ?? 'PLA')}" color="${esc(i.filamentColor ?? '#FFFFFF')}" used_m="${(i.filamentM ?? 0).toFixed(2)}" used_g="${weight}"/>`,
    '  </plate>',
    '</config>',
  ].join('\n');
}

/** The .gcode.3mf bytes for this G-code. */
export function packGcode3mf(gcode: string, info: PackInfo): Uint8Array {
  const g = strToU8(gcode);
  return zipSync(
    {
      '[Content_Types].xml': strToU8(CONTENT_TYPES),
      '_rels/.rels': strToU8(RELS),
      '3D/3dmodel.model': strToU8(MODEL),
      'Metadata/plate_1.gcode': g,
      'Metadata/plate_1.gcode.md5': strToU8(md5Hex(g)),
      'Metadata/slice_info.config': strToU8(sliceInfo(info)),
    },
    { level: 6 },
  );
}

/** For tests and checks: the files in a .3mf. */
export function unpack(bytes: Uint8Array): Record<string, Uint8Array> {
  return unzipSync(bytes);
}

/** Print time and filament from Kiri:Moto's trailer ("; --- print time: 1365s ---"). */
export function kiriStats(gcode: string): { seconds?: number; filamentM?: number } {
  const tail = gcode.slice(-2000);
  const t = /print time:\s*([\d.]+)s/.exec(tail);
  const f = /filament used:\s*([\d.]+)\s*mm/.exec(tail);
  return { seconds: t ? Number(t[1]) : undefined, filamentM: f ? Number(f[1]) / 1000 : undefined };
}
