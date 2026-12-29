/**
 * Browser version: browsers have no raw TCP/TLS, so printer connections go through the
 * BamLan helper (bridge.ts, bridge/bamlan-bridge.cjs), which does the TLS. FTPS data
 * connections share their login's TLS session there (`group`), as the printer requires.
 */
import { openViaHelper } from './bridge';
import type { ByteStream, TlsOptions } from './bytes';

export function openTls(host: string, port: number, timeoutMs: number, opts: TlsOptions = {}): Promise<ByteStream> {
  return openViaHelper({
    host,
    port,
    tls: true,
    timeoutMs,
    group: opts.sessionGroup,
    groupNew: opts.sessionGroupNew,
    maxTls12: opts.maxTls12,
    expectResume: opts.expectResume,
  });
}

export function openTcp(host: string, port: number, timeoutMs: number, group?: string): Promise<ByteStream> {
  return openViaHelper({ host, port, tls: false, timeoutMs, group });
}

const ftpsGroups = new WeakMap<ByteStream, string>();
let seq = 0;

export const ftpsOpeners = {
  openControl: async (host: string, port: number, timeoutMs: number) => {
    // Unique across page loads, since the helper keeps sessions for a while.
    const group = `ftps-${Date.now().toString(36)}-${++seq}`;
    const s = await openTls(host, port, timeoutMs, { maxTls12: true, sessionGroup: group, sessionGroupNew: true });
    ftpsGroups.set(s, group);
    return s;
  },
  // The helper only opens FTPS data ports for an open login, named by its group.
  openData: (host: string, port: number, tls: boolean, timeoutMs: number, control?: ByteStream) => {
    const group = control ? ftpsGroups.get(control) : undefined;
    if (!tls) return openTcp(host, port, timeoutMs, group);
    return openTls(host, port, timeoutMs, { maxTls12: true, expectResume: true, sessionGroup: group });
  },
};
