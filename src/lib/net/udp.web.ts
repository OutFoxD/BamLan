/**
 * Browser version: the BamLan helper listens for the printers' announcements (UDP 2021)
 * and passes them on over a WebSocket (bridge.ts, bridge/bamlan-bridge.cjs).
 */
import { base64ToBytes, bytesToBase64 } from '../base64';
import type { DatagramSocket } from '../discovery/discovery';
import { udpUrl } from './bridge';

export function createUdpSocket(): DatagramSocket {
  let ws: WebSocket | null = null;
  let ready = false;
  const queue: string[] = [];
  const onMsg: ((msg: Uint8Array, rinfo: { address: string; port: number }) => void)[] = [];
  const onErr: ((err: Error) => void)[] = [];
  const out = (m: object) => {
    const s = JSON.stringify(m);
    if (ready && ws?.readyState === 1) ws.send(s);
    else queue.push(s);
  };
  const error = (message: string) => onErr.forEach((cb) => cb(new Error(message)));
  return {
    bind(port, cb) {
      ws = new WebSocket(udpUrl(port));
      ws.onmessage = (e) => {
        let m: { t: string; address?: string; port?: number; data?: string; message?: string };
        try {
          m = JSON.parse(String(e.data));
        } catch {
          return;
        }
        if (m.t === 'ready') {
          ready = true;
          queue.splice(0).forEach((s) => ws?.send(s));
          cb();
        } else if (m.t === 'msg' && m.data) {
          const bytes = base64ToBytes(m.data);
          onMsg.forEach((f) => f(bytes, { address: m.address ?? '', port: m.port ?? 0 }));
        } else if (m.t === 'error') error(m.message ?? 'Discovery failed');
      };
      ws.onerror = () => {
        if (!ready) error('Finding printers needs the BamLan helper');
      };
      ws.onclose = () => {
        ready = false;
      };
    },
    setBroadcast() {
      // the helper always allows broadcast
    },
    addMembership(group) {
      out({ t: 'join', group });
    },
    send(msg, offset, length, port, address, cb) {
      out({ t: 'send', address, port, data: bytesToBase64(msg.subarray(offset, offset + length)) });
      cb?.();
    },
    on(event: 'message' | 'error', cb: any) {
      if (event === 'message') onMsg.push(cb);
      else onErr.push(cb);
      return undefined;
    },
    close() {
      ready = false;
      ws?.close();
      ws = null;
    },
  } as DatagramSocket;
}
