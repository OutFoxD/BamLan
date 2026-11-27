/**
 * Discovery tests: parsing real-world announcement formats, and the listener
 * against a fake printer on node:dgram that announces itself and answers M-SEARCH.
 *
 * Run: npm run test:discovery
 */
import assert from 'node:assert/strict';
import dgram from 'node:dgram';

import { DatagramSocket, Discovery } from '../src/lib/discovery/discovery';
import { parseAnnouncement } from '../src/lib/discovery/ssdp';
import { modelFromCode } from '../src/lib/bambu/models';

const NOTIFY_P1S = [
  'NOTIFY * HTTP/1.1',
  'HOST: 239.255.255.250:1900',
  'Server: UPnP/1.0',
  'Location: 192.168.1.105',
  'NT: urn:bambulab-com:device:3dprinter:1',
  'USN: 01P00A000000001',
  'Cache-Control: max-age=1800',
  'DevModel.bambu.com: C12',
  'DevName.bambu.com: Bambu Lab P1S',
  'DevSignal.bambu.com: -30',
  'DevConnect.bambu.com: lan',
  'DevBind.bambu.com: free',
  'Devseclink.bambu.com: secure',
  'DevVersion.bambu.com: 01.07.00.00',
  'DevCap.bambu.com: 1',
  '',
  '',
].join('\r\n');

const OK_X1C = (ip: string, serial: string) =>
  [
    'HTTP/1.1 200 OK',
    'Server: Buildroot/2018.02-rc3 UPnP/1.0 ssdpd/1.8',
    `Location: ${ip}`,
    'ST: urn:bambulab-com:device:3dprinter:1',
    'EXT:',
    `USN: ${serial}`,
    'DevModel.bambu.com: 3DPrinter-X1-Carbon',
    'DevName.bambu.com: Workshop',
    'DevConnect.bambu.com: cloud',
    '',
    '',
  ].join('\r\n');

const tests: [string, () => Promise<void> | void][] = [];
const test = (n: string, f: () => Promise<void> | void) => tests.push([n, f]);

test('parses NOTIFY and M-SEARCH replies, ignores other SSDP', () => {
  const p = parseAnnouncement(NOTIFY_P1S)!;
  assert.deepEqual([p.serial, p.ip, p.name, p.model, p.connect, p.firmware, p.signal], [
    '01P00A000000001', '192.168.1.105', 'Bambu Lab P1S', 'P1S', 'lan', '01.07.00.00', -30,
  ]);
  const x = parseAnnouncement(OK_X1C('10.0.0.7', '00m00a000000002'))!;
  assert.deepEqual([x.serial, x.model, x.modelName, x.connect], ['00M00A000000002', 'X1C', 'X1 Carbon', 'cloud']);
  assert.equal(parseAnnouncement(NOTIFY_P1S.replace('urn:bambulab-com:device:3dprinter:1', 'upnp:rootdevice')), null);
  assert.equal(parseAnnouncement('M-SEARCH * HTTP/1.1\r\nST: urn:bambulab-com:device:3dprinter:1\r\n\r\n'), null);
  // No usable Location → use the sender's address.
  assert.equal(parseAnnouncement(NOTIFY_P1S.replace('Location: 192.168.1.105', 'Location: printer'), '192.168.1.9')!.ip, '192.168.1.9');
});

test('model codes from Bambu Studio', () => {
  assert.equal(modelFromCode('BL-P001').model, 'X1C');
  assert.equal(modelFromCode('N2S').model, 'A1');
  assert.equal(modelFromCode('O1D').name, 'H2D');
  assert.equal(modelFromCode('N6').name, 'X2D');
  assert.equal(modelFromCode('XYZ').model, 'OTHER');
});

test('finds printers by announcement and by M-SEARCH reply, forgets silent ones', async () => {
  const LISTEN = 42021;
  // Fake printer: answers M-SEARCH (unicast back to the sender) like Bambu printers do.
  const printer = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  const searches: string[] = [];
  await new Promise<void>((r) => printer.bind(0, '127.0.0.1', () => r()));
  const printerPort = printer.address().port;
  printer.on('message', (msg, rinfo) => {
    searches.push(msg.toString());
    if (msg.toString().startsWith('M-SEARCH')) printer.send(OK_X1C('192.168.178.30', '00M00A123456789'), rinfo.port, rinfo.address);
  });

  const disco = new Discovery(() => dgram.createSocket({ type: 'udp4', reuseAddr: true }) as unknown as DatagramSocket, {
    listenPort: LISTEN,
    searchTargets: [{ address: '127.0.0.1', port: printerPort }],
    intervalMs: 300,
    ttlMs: 900,
  });
  const release = disco.acquire();
  try {
    const wait = async (fn: () => boolean, label: string, ms = 3000) => {
      const t = Date.now();
      while (!fn()) {
        if (Date.now() - t > ms) throw new Error('timed out: ' + label);
        await new Promise((r) => setTimeout(r, 30));
      }
    };
    await wait(() => disco.getSnapshot().found.some((f) => f.serial === '00M00A123456789'), 'M-SEARCH reply');
    assert.match(searches[0], /^M-SEARCH \* HTTP\/1\.1\r\n[\s\S]*ST: urn:bambulab-com:device:3dprinter:1/);
    assert.equal(disco.getSnapshot().running, true);

    // An unsolicited broadcast-style announcement from a second printer.
    const sender = dgram.createSocket('udp4');
    sender.send(NOTIFY_P1S, LISTEN, '127.0.0.1');
    await wait(() => disco.getSnapshot().found.length === 2, 'NOTIFY');
    sender.close();
    assert.deepEqual(
      disco.getSnapshot().found.map((f) => f.name),
      ['Bambu Lab P1S', 'Workshop'],
    );

    // The P1S goes quiet; the X1C keeps answering searches.
    await wait(() => disco.getSnapshot().found.length === 1, 'expiry', 3000);
    assert.equal(disco.getSnapshot().found[0].serial, '00M00A123456789');
  } finally {
    release();
    printer.close();
  }
  assert.equal(disco.getSnapshot().running, false);
});

test('reference counting: stops only when the last user releases', () => {
  let made = 0;
  let closed = 0;
  const fake = (): DatagramSocket => {
    made++;
    return {
      bind: () => {},
      setBroadcast: () => {},
      addMembership: () => {},
      send: () => {},
      on: () => undefined,
      close: () => void closed++,
    };
  };
  const d = new Discovery(fake);
  const a = d.acquire();
  const b = d.acquire();
  a();
  a(); // double release is harmless
  assert.equal(closed, 0);
  b();
  assert.deepEqual([made, closed], [1, 1]);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log('  ✓', name);
  } catch (e) {
    failed++;
    console.log('  ✗', name, '\n    ', (e as Error).stack?.split('\n').slice(0, 4).join('\n     '));
  }
}
console.log(failed ? `\n${failed} failed` : `\nall ${tests.length} passed`);
process.exit(failed ? 1 : 0);
