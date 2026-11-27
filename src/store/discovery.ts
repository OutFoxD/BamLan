/**
 * App-wide printer discovery, plus one convenience: when a saved printer shows
 * up at a new IP address (DHCP), its saved address is updated.
 */
import { useEffect, useSyncExternalStore } from 'react';

import { Discovery, DiscoverySnapshot } from '@/lib/discovery/discovery';
import { createUdpSocket } from '@/lib/net/udp';
import { printers } from './printers';

export const discovery = new Discovery(createUdpSocket);

discovery.subscribe(() => {
  for (const found of discovery.getSnapshot().found) {
    const cfg = printers.getConfigs().find((c) => !c.demo && c.serial.trim().toUpperCase() === found.serial);
    // Only replace IP addresses; leave hostnames people typed alone.
    const isIp = cfg && /^\d{1,3}(\.\d{1,3}){3}$/.test(cfg.host.trim());
    if (cfg && isIp && cfg.host.trim() !== found.ip) void printers.save({ ...cfg, host: found.ip });
  }
});

/** Runs discovery while the calling screen is mounted. */
export function useDiscovery(enabled = true): DiscoverySnapshot {
  useEffect(() => (enabled ? discovery.acquire() : undefined), [enabled]);
  return useSyncExternalStore(discovery.subscribe, discovery.getSnapshot, discovery.getSnapshot);
}
