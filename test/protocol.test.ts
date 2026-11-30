/**
 * End-to-end test of the printer connection layer against a fake "printer":
 * a real MQTT broker (aedes) behind TLS with a self-signed cert, which answers
 * pushall/get_version like a Bambu printer does.
 *
 * Run: npm run test:protocol
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';
import { Aedes } from 'aedes';

import { cmd, fanGcode, heaterGcode } from '../src/lib/bambu/commands';
import { PrinterConnection, PrinterConfig } from '../src/lib/bambu/connection';
import { demoReport, demoVersion } from '../src/lib/bambu/demoData';
import { hold } from '../src/lib/bambu/holds';
import { guessModelFromSerial } from '../src/lib/bambu/models';
import { mergeReport, normalize } from '../src/lib/bambu/state';
import { authPacket, JpegFrameParser } from '../src/lib/camera/jpegStream';
import { ByteStream, toBase64, utf8Decode, utf8Encode } from '../src/lib/net/bytes';

const SERIAL = '00M00A123456789';
const CODE = 'a1b2c3d4';

// ---------------------------------------------------------------- helpers

function selfSignedCert() {
  const dir = mkdtempSync(join(tmpdir(), 'bamlan-'));
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=' + SERIAL,
    '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'),
  ], { stdio: 'ignore' });
  return { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) };
}

/** Node TLS → ByteStream, delivering data in small chunks to stress the parser. */
function nodeOpener(port: number, chunk = 0) {
  return (host: string, _port: number, timeoutMs: number) =>
    new Promise<ByteStream>((resolve, reject) => {
      const s = tls.connect({ host, port, rejectUnauthorized: false, timeout: timeoutMs }, () => {
        const dataCbs: ((c: Uint8Array) => void)[] = [];
        const closeCbs: ((e?: Error) => void)[] = [];
        let closed = false;
        const fire = (e?: Error) => {
          if (closed) return;
          closed = true;
          closeCbs.forEach((cb) => cb(e));
        };
        s.on('data', (d: Buffer) => {
          const u = new Uint8Array(d);
          if (!chunk) return dataCbs.forEach((cb) => cb(u));
          for (let i = 0; i < u.length; i += chunk) {
            const part = u.slice(i, i + chunk);
            dataCbs.forEach((cb) => cb(part));
          }
        });
        s.on('close', () => fire());
        s.on('error', (e) => fire(e));
        resolve({
          write: (d) => s.write(d),
          destroy: () => s.destroy(),
          onData: (cb) => dataCbs.push(cb),
          onClose: (cb) => closeCbs.push(cb),
        });
      });
      s.once('error', reject);
    });
}

function waitFor<T>(fn: () => T | undefined | false, ms = 5000, label = 'condition'): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      const v = fn();
      if (v) return resolve(v as T);
      if (Date.now() - start > ms) return reject(new Error('Timed out waiting for ' + label));
      setTimeout(tick, 20);
    };
    tick();
  });
}

async function fakePrinter(opts: { bigPayload?: boolean } = {}) {
  const broker = await Aedes.createBroker();
  const requests: any[] = [];
  broker.authenticate = (_client, username, password, cb) => {
    const ok = username === 'bblp' && password?.toString() === CODE;
    if (ok) cb(null, true);
    else {
      const err: any = new Error('bad auth');
      err.returnCode = 4;
      cb(err, false);
    }
  };
  const publish = (obj: unknown) =>
    broker.publish(
      { cmd: 'publish', topic: `device/${SERIAL}/report`, payload: Buffer.from(JSON.stringify(obj)), qos: 0, retain: false, dup: false },
      () => {},
    );
  broker.on('publish', (packet, client) => {
    if (!client || packet.topic !== `device/${SERIAL}/request`) return;
    const msg = JSON.parse(packet.payload.toString());
    requests.push(msg);
    if (msg.pushing?.command === 'pushall') {
      const report = demoReport();
      if (opts.bigPayload) (report.print as any).padding = 'x'.repeat(300_000); // 3-byte length varint
      setTimeout(() => publish(report), 10);
    }
    if (msg.info?.command === 'get_version') setTimeout(() => publish(demoVersion()), 10);
  });
  const server = tls.createServer(selfSignedCert(), (sock) => broker.handle(sock));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as net.AddressInfo).port;
  return {
    port,
    requests,
    publish,
    kickAll: () => {
      for (const c of Object.values((broker as any).clients ?? {})) (c as any).close();
    },
    close: () =>
      new Promise<void>((r) => {
        server.close();
        broker.close(() => r());
      }),
  };
}

const config = (over: Partial<PrinterConfig> = {}): PrinterConfig => ({
  id: 't',
  name: 'MoFo',
  host: '127.0.0.1',
  serial: SERIAL,
  accessCode: CODE,
  cameraMode: 'auto',
  ...over,
});

// ---------------------------------------------------------------- tests

const tests: [string, () => Promise<void> | void][] = [];
const test = (name: string, fn: () => Promise<void> | void) => tests.push([name, fn]);

test('utf8 + base64 round-trip', () => {
  const s = 'Grüße 🧵 – Kabelclip';
  assert.equal(utf8Decode(utf8Encode(s)), s);
  const bytes = utf8Encode('any carnal pleasure.');
  assert.equal(toBase64(bytes), Buffer.from(bytes).toString('base64'));
  for (let n = 0; n < 7; n++) {
    const b = Uint8Array.from({ length: n }, (_, i) => (i * 37) & 255);
    assert.equal(toBase64(b), Buffer.from(b).toString('base64'));
  }
});

test('serial prefix → model', () => {
  assert.equal(guessModelFromSerial(SERIAL), 'X1C');
  assert.equal(guessModelFromSerial('01P00A000000000'), 'P1S');
});

test('normalize full X1C report', () => {
  const s = normalize(demoReport(), demoVersion());
  assert.equal(s.state, 'printing');
  assert.equal(s.progress, 38);
  assert.equal(s.layer, 61);
  assert.deepEqual(s.nozzle, { temp: 219.6, target: 220 });
  assert.equal(s.chamber?.temp, 31);
  assert.equal(s.fans.part, 100);
  assert.equal(s.fans.aux, 40);
  assert.equal(s.light, true);
  assert.equal(s.ams[0].trays.length, 4);
  assert.equal(s.ams[0].trays[0].active, true);
  assert.equal(s.ams[0].trays[1].color, '#2B2B2D');
  assert.equal(s.ams[0].trays[3].remain, null);
  assert.equal(s.ams[0].humidity, 18);
  assert.equal(s.productName, 'Bambu Lab X1-Carbon');
  assert.equal(s.stage, 'Printing');
});

test('new-firmware packed temps', () => {
  const s = normalize({ print: { device: { bed: { info: { temp: (60 << 16) | 58 } }, ctc: { info: { temp: 43 } } } } });
  assert.deepEqual(s.bed, { temp: 58, target: 60 });
  assert.deepEqual(s.chamber, { temp: 43, target: 0 });
});

test('P1-style delta merge', () => {
  let raw: any = demoReport();
  raw = mergeReport(raw, { print: { mc_percent: 39, ams: { ams: [{ id: '0', tray: [{ id: '0', remain: 70 }] }] } } });
  raw = mergeReport(raw, { print: { ams: { ams: [{ id: '0', tray: [{ id: '2' }] }] } } }); // spool removed
  const s = normalize(raw);
  assert.equal(s.progress, 39);
  assert.equal(s.ams[0].trays[0].remain, 70);
  assert.equal(s.ams[0].trays[0].type, 'PLA'); // kept from before
  assert.equal(s.ams[0].trays[2].empty, true);
  assert.equal(s.ams[0].trays.length, 4);
});

test('HMS + error code formatting', () => {
  const s = normalize({ print: { hms: [{ attr: 0x03000100, code: 0x00010007 }], print_error: 0x0300800a } });
  assert.equal(s.hms[0].code, '0300_0100_0001_0007');
  assert.equal(s.printError, '0300_800A');
});

test('gcode helpers', () => {
  assert.equal(heaterGcode('bed', 60.4), 'M140 S60');
  assert.equal(fanGcode('aux', 50), 'M106 P2 S128');
  assert.equal(fanGcode('part', 100), 'M106 P1 S255');
  assert.match(String((cmd.gcode('G28') as any).print.param), /^G28\n$/);
});

test('JPEG camera framing', () => {
  const p = authPacket(CODE);
  assert.equal(p.length, 80);
  assert.equal(p[0], 0x40);
  assert.equal(p[5], 0x30);
  assert.equal(utf8Decode(p, 16, 20), 'bblp');
  assert.equal(utf8Decode(p, 48, 56), CODE);

  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  const frame = new Uint8Array(16 + jpeg.length);
  frame[0] = jpeg.length;
  frame.set(jpeg, 16);
  const stream = new Uint8Array(frame.length * 2);
  stream.set(frame, 0);
  stream.set(frame, frame.length);
  const parser = new JpegFrameParser();
  const out: Uint8Array[] = [];
  for (let i = 0; i < stream.length; i += 5) out.push(...parser.push(stream.slice(i, i + 5)));
  assert.equal(out.length, 2);
  assert.deepEqual(Array.from(out[1]), Array.from(jpeg));
});

test('connects, gets full status + model, sends commands', async () => {
  const printer = await fakePrinter();
  const conn = new PrinterConnection(config(), nodeOpener(printer.port, 97));
  try {
    conn.start();
    const snap = await waitFor(() => conn.getSnapshot().printer && conn.getSnapshot().detectedModel && conn.getSnapshot(), 5000, 'status');
    assert.equal(snap.status, 'online');
    assert.equal(snap.printer!.jobName, 'Cable clip v3 (x12)');
    assert.equal(snap.detectedModel, 'X1C');

    assert.equal(conn.send(cmd.light(false), hold.light(false)), true);
    assert.equal(conn.getSnapshot().printer!.light, false, 'shows the new value at once');
    conn.send(cmd.speed(3));
    conn.send(cmd.gcode(heaterGcode('nozzle', 0)));
    await waitFor(() => printer.requests.length >= 5, 2000, 'requests');
    const light = printer.requests.find((r) => r.system?.command === 'ledctrl');
    assert.equal(light.system.led_mode, 'off');
    assert.equal(printer.requests.find((r) => r.print?.command === 'print_speed').print.param, '3');
    assert.equal(printer.requests.find((r) => r.print?.command === 'gcode_line').print.param, 'M104 S0\n');

    // Delta from the printer
    printer.publish({ print: { command: 'push_status', mc_percent: 55, gcode_state: 'PAUSE' } });
    await waitFor(() => conn.getSnapshot().printer!.progress === 55, 2000, 'delta');
    assert.equal(conn.getSnapshot().printer!.state, 'paused');
    assert.equal(conn.getSnapshot().printer!.layer, 61);
  } finally {
    conn.stop();
    await printer.close();
  }
});

test('holds survive stale reports, release on confirm or timeout', async () => {
  const printer = await fakePrinter();
  const conn = new PrinterConnection(config(), nodeOpener(printer.port));
  const light = (mode: string) => ({ print: { command: 'push_status', lights_report: [{ node: 'chamber_light', mode }] } });
  try {
    conn.start();
    await waitFor(() => conn.getSnapshot().printer?.light === true, 5000, 'status');
    conn.send(cmd.light(false), hold.light(false));
    // The printer hasn't applied it yet and keeps reporting "on" — the UI must not flip back.
    for (let i = 0; i < 3; i++) {
      printer.publish(light('on'));
      await new Promise((r) => setTimeout(r, 250));
      assert.equal(conn.getSnapshot().printer!.light, false, 'stale report must not revert');
    }
    printer.publish(light('off')); // confirmed
    await new Promise((r) => setTimeout(r, 300));
    printer.publish(light('on')); // someone switched it on at the printer
    await waitFor(() => conn.getSnapshot().printer!.light === true, 2000, 'real change after confirm');

    // A command the printer ignores: the hold expires and the real value shows.
    conn.send(cmd.speed(4), { ...hold.speed(4), ms: 400 });
    assert.equal(conn.getSnapshot().printer!.speedLevel, 4);
    await waitFor(() => conn.getSnapshot().printer!.speedLevel === 2, 2000, 'expired hold');
  } finally {
    conn.stop();
    await printer.close();
  }
});

test('fan off: a 10% report does not count as off', () => {
  const base = normalize(demoReport());
  const h = hold.fan('part', 0);
  assert.equal(h.apply(base).fans.part, 0);
  assert.equal(h.confirmed({ ...base, fans: { ...base.fans, part: 10 } }), false);
  assert.equal(h.confirmed({ ...base, fans: { ...base.fans, part: 0 } }), true);
  assert.equal(hold.fan('aux', 60).confirmed({ ...base, fans: { ...base.fans, aux: 70 } }), true);
  assert.equal(fanGcode('part', 0), 'M106 P1 S0');
});

test('large (300 KB) report across tiny chunks', async () => {
  const printer = await fakePrinter({ bigPayload: true });
  const conn = new PrinterConnection(config(), nodeOpener(printer.port, 1000));
  try {
    conn.start();
    await waitFor(() => conn.getSnapshot().printer, 8000, 'big status');
    assert.equal(conn.getSnapshot().printer!.progress, 38);
  } finally {
    conn.stop();
    await printer.close();
  }
});

test('wrong access code → auth error', async () => {
  const printer = await fakePrinter();
  const conn = new PrinterConnection(config({ accessCode: 'nope1234' }), nodeOpener(printer.port));
  try {
    conn.start();
    const s = await waitFor(() => conn.getSnapshot().errorKind && conn.getSnapshot(), 5000, 'auth error');
    assert.equal(s.errorKind, 'auth');
    assert.equal(s.status, 'offline');
  } finally {
    conn.stop();
    await printer.close();
  }
});

test('unreachable printer', async () => {
  const srv = net.createServer();
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const port = (srv.address() as net.AddressInfo).port;
  srv.close();
  const conn = new PrinterConnection(config(), nodeOpener(port));
  try {
    conn.start();
    const s = await waitFor(() => conn.getSnapshot().errorKind && conn.getSnapshot(), 5000, 'unreachable');
    assert.equal(s.errorKind, 'unreachable');
  } finally {
    conn.stop();
  }
});

test('reconnects after the printer drops the connection', async () => {
  const printer = await fakePrinter();
  const conn = new PrinterConnection(config(), nodeOpener(printer.port));
  try {
    conn.start();
    await waitFor(() => conn.getSnapshot().printer, 5000, 'first status');
    const before = printer.requests.filter((r) => r.pushing).length;
    printer.kickAll();
    await waitFor(() => conn.getSnapshot().status === 'offline', 3000, 'offline');
    await waitFor(() => conn.getSnapshot().status === 'online', 5000, 'back online');
    await waitFor(() => printer.requests.filter((r) => r.pushing).length > before, 3000, 'pushall again');
  } finally {
    conn.stop();
    await printer.close();
  }
});

test('not connected: next try time, "try now" connects at once, refused vs not answering', async () => {
  const printer = await fakePrinter();
  let failNext = 1;
  const real = nodeOpener(printer.port);
  const opener = (host: string, port: number, timeoutMs: number) => {
    if (failNext-- > 0) return Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:8883'));
    return real(host, port, timeoutMs);
  };
  const conn = new PrinterConnection(config(), opener);
  try {
    conn.start();
    const off = await waitFor(() => conn.getSnapshot().status === 'offline' && conn.getSnapshot(), 3000, 'offline');
    assert.match(off.error!, /refused the connection/);
    assert.ok(off.retryAt && off.retryAt > Date.now(), 'says when the next try is');
    conn.reconnectNow();
    const on = await waitFor(() => conn.getSnapshot().status === 'online' && conn.getSnapshot(), 3000, 'online');
    assert.equal(on.retryAt, null);
    assert.equal(on.error, null);
  } finally {
    conn.stop();
    await printer.close();
  }
});

test('wrong serial → no-data hint', async () => {
  const printer = await fakePrinter();
  const conn = new PrinterConnection(config({ serial: '00M000000000000' }), nodeOpener(printer.port));
  try {
    conn.start();
    await waitFor(() => conn.getSnapshot().status === 'online', 5000, 'online');
    const s = await waitFor(() => conn.getSnapshot().errorKind === 'nodata' && conn.getSnapshot(), 12000, 'nodata');
    assert.match(s.error!, /serial/);
  } finally {
    conn.stop();
    await printer.close();
  }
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
