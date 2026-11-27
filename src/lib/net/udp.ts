import dgram from 'react-native-udp';

import type { DatagramSocket } from '../discovery/discovery';

/** UDP socket for printer discovery (react-native-udp mirrors node:dgram). */
export function createUdpSocket(): DatagramSocket {
  return dgram.createSocket({ type: 'udp4', reusePort: true }) as unknown as DatagramSocket;
}
