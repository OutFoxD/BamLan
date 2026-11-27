/**
 * Bambu printers announce themselves with SSDP-style messages on UDP 2021
 * (broadcast) and 1990/2021 (multicast 239.255.255.250), every few seconds:
 *
 *   NOTIFY * HTTP/1.1
 *   Location: 192.168.1.105
 *   NT: urn:bambulab-com:device:3dprinter:1
 *   USN: <serial>
 *   DevModel.bambu.com: C12
 *   DevName.bambu.com: Bambu Lab P1S
 *   DevConnect.bambu.com: lan
 *   DevBind.bambu.com: free
 *   DevVersion.bambu.com: 01.07.00.00
 *
 * They also answer M-SEARCH with the same fields in an HTTP/1.1 200 OK.
 */
import { modelFromCode, PrinterModel } from '../bambu/models';

export const BAMBU_ST = 'urn:bambulab-com:device:3dprinter:1';
export const SSDP_GROUP = '239.255.255.250';

export interface FoundPrinter {
  serial: string;
  ip: string;
  name: string;
  model: PrinterModel;
  modelName: string;
  /** 'lan' when LAN Only mode is on. */
  connect: string;
  firmware: string | null;
  signal: number | null;
  seenAt: number;
}

export function parseAnnouncement(text: string, fromIp?: string, now = Date.now()): FoundPrinter | null {
  const lines = text.split(/\r?\n/);
  if (!/^(NOTIFY \* HTTP\/1\.1|HTTP\/1\.1 200)/i.test(lines[0] ?? '')) return null;
  const h: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    const i = line.indexOf(':');
    if (i > 0) h[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  const kind = h.nt ?? h.st ?? '';
  if (!kind.toLowerCase().includes('bambulab')) return null;
  const serial = (h.usn ?? '').replace(/^uuid:/i, '').split('::')[0].trim().toUpperCase();
  // Location is a bare IP on Bambu printers; fall back to the packet's sender.
  const loc = (h.location ?? '').replace(/^https?:\/\//i, '').split(/[/:]/)[0];
  const ip = /^\d{1,3}(\.\d{1,3}){3}$/.test(loc) ? loc : fromIp ?? '';
  if (!serial || !ip) return null;
  const { model, name: modelName } = modelFromCode(h['devmodel.bambu.com'] ?? '');
  const signal = Number(h['devsignal.bambu.com']);
  return {
    serial,
    ip,
    name: h['devname.bambu.com'] || `Bambu Lab ${modelName}`,
    model,
    modelName,
    connect: (h['devconnect.bambu.com'] ?? '').toLowerCase(),
    firmware: h['devversion.bambu.com'] || null,
    signal: Number.isFinite(signal) ? signal : null,
    seenAt: now,
  };
}

export function mSearch(port = 1990): string {
  return [
    'M-SEARCH * HTTP/1.1',
    `HOST: ${SSDP_GROUP}:${port}`,
    'MAN: "ssdp:discover"',
    'MX: 3',
    `ST: ${BAMBU_ST}`,
    '',
    '',
  ].join('\r\n');
}
