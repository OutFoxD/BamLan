/**
 * The BamLan helper (bridge/bamlan-bridge.cjs) with the browser side (src/lib/net/bridge.ts,
 * tls.web.ts, udp.web.ts) over Node's built-in WebSocket:
 * - finding the helper; refusing other pages' origins and destinations outside the LAN
 * - a TLS echo server: both directions, 5 MB with backpressure, half-close
 * - a fake printer (aedes MQTT behind TLS): status and commands, like the app
 * - vsftpd that requires TLS session reuse on data connections (like the X1C): list,
 *   download, upload, delete, two logins after each other (needs root + vsftpd)
 * - UDP relay both ways; serving the app's files (folder and zip)
 */
import assert from 'node:assert/strict';
import { ChildProcess, execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { createRequire } from 'node:module';

import { Aedes } from 'aedes';
import { strToU8, zipSync } from 'fflate';

import { cmd } from '../src/lib/bambu/commands';
import { PrinterConnection, PrinterConfig } from '../src/lib/bambu/connection';
import { demoReport, demoVersion } from '../src/lib/bambu/demoData';
import { findHelper, helperState, openViaHelper, setHelperAddress } from '../src/lib/net/bridge';
import { FtpsClient } from '../src/lib/net/ftps';
import { ftpsOpeners, openTcp, openTls } from '../src/lib/net/tls.web';
import { createUdpSocket } from '../src/lib/net/udp.web';

const require = createRequire(import.meta.url);
const bridge = require('../bridge/bamlan-bridge.cjs');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bamlan-bridge-'));
const SERIAL = '00M00A123456789';
const CODE = 'a1b2c3d4'; // dummy access code
const tests: [string, () => Promise<void>][] = [];
const test = (n: string, f: () => Promise<void>) => tests.push([n, f]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function cert() {
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=' + SERIAL,
    '-keyout', path.join(work, 'key.pem'), '-out', path.join(work, 'cert.pem'),
  ], { stdio: 'ignore' });
  return { key: fs.readFileSync(path.join(work, 'key.pem')), cert: fs.readFileSync(path.join(work, 'cert.pem')) };
}

async function waitFor<T>(fn: () => T | undefined | false | null, ms = 5000, label = 'condition'): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v as T;
    if (Date.now() - start > ms) throw new Error('Timed out waiting for ' + label);
    await sleep(20);
  }
}

let helperPort = 0;
let creds: { key: Buffer; cert: Buffer };

// ------------------------------------------------------------------ helper found / refused

test('finds the helper; a wrong address says it is not running', async () => {
  await setHelperAddress('127.0.0.1:1');
  assert.equal(helperState().status, 'missing');
  await assert.rejects(openTls('127.0.0.1', 8883, 2000), /helper isn't running at 127\.0\.0\.1:1/);
  const s = await setHelperAddress(`http://127.0.0.1:${helperPort}/`);
  assert.equal(s.status, 'found');
  assert.equal(s.address, `127.0.0.1:${helperPort}`);
  assert.equal(s.info?.web, true);
});

test('refuses destinations outside the local network and pages from other sites', async () => {
  await assert.rejects(openTls('8.8.8.8', 443, 3000), /isn't on the local network/);
  await assert.rejects(openTls('example.com', 443, 3000), /isn't on the local network|Can't find/);
  const upgrade = (origin?: string) =>
    new Promise<number>((resolve) => {
      const req = http.request({
        host: '127.0.0.1',
        port: helperPort,
        path: '/bridge?op=info',
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Version': '13',
          'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
          ...(origin ? { Origin: origin } : {}),
        },
      });
      req.on('upgrade', (res, sock) => {
        sock.destroy();
        resolve(res.statusCode ?? 0);
      });
      req.on('response', (res) => resolve(res.statusCode ?? 0));
      req.on('error', () => resolve(-1));
      req.end();
    });
  assert.equal(await upgrade('https://evil.example'), 403);
  assert.equal(await upgrade('null'), 403);
  assert.equal(await upgrade('https://protofox.at'), 101);
  assert.equal(await upgrade(`http://127.0.0.1:${helperPort}`), 101, 'its own page');
  assert.equal(await upgrade('http://localhost:8081'), 101, 'the dev server');
  assert.equal(bridge.ipPrivate('192.168.178.30'), true);
  assert.equal(bridge.ipPrivate('100.101.102.103'), true, 'Tailscale');
  assert.equal(bridge.ipPrivate('fd12::1'), true);
  assert.equal(bridge.ipPrivate('172.32.0.1'), false);
  assert.equal(bridge.ipPrivate('1.1.1.1'), false);
});

// ------------------------------------------------------------------ TLS echo

test('TLS through the helper: both ways, 5 MB with backpressure, half-close', async () => {
  const got: Buffer[] = [];
  let sawEnd = false;
  const server = tls.createServer(creds, (s) => {
    s.on('data', (d) => {
      got.push(d);
      if (d.toString().startsWith('ping')) s.write('pong');
      if (d.toString().startsWith('big')) s.write(Buffer.alloc(5_000_000, 7));
    });
    s.on('end', () => {
      sawEnd = true;
      s.end('bye');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as net.AddressInfo).port;
  try {
    const s = await openTls('127.0.0.1', port, 3000);
    const recv: Uint8Array[] = [];
    let closed = false;
    s.onData((d) => recv.push(d));
    s.onClose(() => (closed = true));
    s.write(new TextEncoder().encode('ping'));
    await waitFor(() => Buffer.concat(recv).toString() === 'pong', 3000, 'pong');
    recv.length = 0;
    s.write(new TextEncoder().encode('big'));
    await waitFor(() => recv.reduce((a, b) => a + b.length, 0) >= 5_000_000, 10000, '5 MB down');
    const upload = randomBytes(5_000_000);
    for (let o = 0; o < upload.length; o += 128 * 1024) await s.writeAsync!(new Uint8Array(upload.subarray(o, o + 128 * 1024)));
    await waitFor(() => got.reduce((a, b) => a + b.length, 0) >= 5_000_000 + 7, 10000, '5 MB up');
    assert.ok(Buffer.concat(got).subarray(7).equals(upload));
    recv.length = 0;
    await s.end!();
    await waitFor(() => sawEnd && closed, 5000, 'half-close');
    assert.equal(Buffer.concat(recv).toString(), 'bye', 'data after our end still arrives');
  } finally {
    server.close();
  }
});

test('plain TCP (rtsp:// cameras) and a refused port', async () => {
  const server = net.createServer((s) => s.end('RTSP/1.0 200 OK\r\n\r\n'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as net.AddressInfo).port;
  const s = await openTcp('127.0.0.1', port, 3000);
  const recv: Uint8Array[] = [];
  s.onData((d) => recv.push(d));
  await waitFor(() => Buffer.concat(recv).toString().startsWith('RTSP/1.0 200'), 3000, 'answer');
  server.close();
  await assert.rejects(openTcp('127.0.0.1', 1, 3000), /Refused by 127\.0\.0\.1:1|Can't reach/);
});

// ------------------------------------------------------------------ MQTT, as the app does it

test('printer status and commands over MQTT through the helper', async () => {
  const broker = await Aedes.createBroker();
  const requests: any[] = [];
  broker.authenticate = (_c, user, pass, cb) => cb(null, user === 'bblp' && pass?.toString() === CODE);
  const publish = (obj: unknown) =>
    broker.publish(
      { cmd: 'publish', topic: `device/${SERIAL}/report`, payload: Buffer.from(JSON.stringify(obj)), qos: 0, retain: false, dup: false },
      () => {},
    );
  broker.on('publish', (packet, client) => {
    if (!client || packet.topic !== `device/${SERIAL}/request`) return;
    const msg = JSON.parse(packet.payload.toString());
    requests.push(msg);
    if (msg.pushing?.command === 'pushall') setTimeout(() => publish(demoReport()), 10);
    if (msg.info?.command === 'get_version') setTimeout(() => publish(demoVersion()), 10);
  });
  const server = tls.createServer(creds, (sock) => broker.handle(sock));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as net.AddressInfo).port;
  const config: PrinterConfig = {
    id: 't', name: 'MoFo', host: '127.0.0.1', serial: SERIAL, accessCode: CODE, cameraMode: 'auto',
  } as PrinterConfig;
  const conn = new PrinterConnection(config, (host, _port, t, o) => openTls(host, port, t, o));
  try {
    conn.start();
    const snap = await waitFor(() => conn.getSnapshot().printer && conn.getSnapshot().detectedModel && conn.getSnapshot(), 8000, 'status');
    assert.equal(snap.status, 'online');
    assert.equal(snap.printer!.jobName, 'Cable clip v3 (x12)');
    conn.send(cmd.light(false));
    await waitFor(() => requests.some((r) => r.system?.command === 'ledctrl' && r.system.led_mode === 'off'), 3000, 'light command');
  } finally {
    conn.stop();
    server.close();
    await new Promise<void>((r) => broker.close(() => r()));
  }
});

// ------------------------------------------------------------------ FTPS with session reuse (vsftpd, root)

const FTP_USER = 'bblp';
const FTP_PASS = 'test1234'; // dummy access code
const ftpRoot = path.join(work, 'sd');

function vsftpd(port: number, pasvFrom: number): ChildProcess {
  try {
    execFileSync('id', [FTP_USER], { stdio: 'ignore' });
  } catch {
    execFileSync('useradd', ['-M', '-s', '/bin/bash', FTP_USER]);
  }
  execFileSync('chpasswd', { input: `${FTP_USER}:${FTP_PASS}\n` });
  execFileSync('usermod', ['-d', ftpRoot, FTP_USER]);
  fs.chmodSync(work, 0o755);
  fs.mkdirSync(path.join(ftpRoot, 'timelapse'), { recursive: true });
  fs.writeFileSync(path.join(ftpRoot, 'timelapse', 'video.mp4'), randomBytes(3_000_000));
  execFileSync('chown', ['-R', FTP_USER, ftpRoot]);
  fs.mkdirSync('/var/run/vsftpd/empty', { recursive: true });
  const conf = path.join(work, 'vsftpd.conf');
  fs.writeFileSync(
    conf,
    [
      'listen=YES', `listen_port=${port}`, 'listen_address=127.0.0.1', 'background=NO',
      'local_enable=YES', 'write_enable=YES', 'local_umask=022', `local_root=${ftpRoot}`,
      'anonymous_enable=NO', 'chroot_local_user=YES', 'allow_writeable_chroot=YES',
      'seccomp_sandbox=NO', 'isolate=NO', 'isolate_network=NO',
      'pasv_enable=YES', `pasv_min_port=${pasvFrom}`, `pasv_max_port=${pasvFrom + 20}`,
      'ssl_enable=YES', 'implicit_ssl=YES',
      `rsa_cert_file=${path.join(work, 'cert.pem')}`, `rsa_private_key_file=${path.join(work, 'key.pem')}`,
      'force_local_logins_ssl=YES', 'force_local_data_ssl=YES', 'require_ssl_reuse=YES',
      'ssl_ciphers=HIGH', 'pam_service_name=vsftpd',
    ].join('\n') + '\n',
  );
  return spawn('vsftpd', [conf], { stdio: 'ignore' });
}

test('FTPS through the helper: data connections resume their login\'s session (vsftpd require_ssl_reuse)', async () => {
  if (process.getuid?.() !== 0 || !fs.existsSync('/usr/sbin/vsftpd')) {
    console.log('    (skipped: needs root and vsftpd)');
    return;
  }
  const proc = vsftpd(2996, 52000);
  try {
    await sleep(500);
    const cfg = { host: '127.0.0.1', port: 2996, user: FTP_USER, password: FTP_PASS, timeoutMs: 8000, ...ftpsOpeners };
    for (let login = 0; login < 2; login++) {
      const c = await FtpsClient.open(cfg, ['tls']);
      const videos = await c.list('/timelapse');
      assert.equal(videos[0].size, 3_000_000, `login ${login + 1}: list`);
      const parts: Uint8Array[] = [];
      const n = await c.download('/timelapse/video.mp4', (d) => void parts.push(d), () => {});
      assert.equal(n, 3_000_000);
      assert.ok(Buffer.concat(parts).equals(fs.readFileSync(path.join(ftpRoot, 'timelapse', 'video.mp4'))));
      const payload = randomBytes(5_000_000);
      let off = 0;
      const sent = await c.upload(`/upload-${login}.bin`, async () => {
        if (off >= payload.length) return null;
        const chunk = payload.subarray(off, off + 128 * 1024);
        off += chunk.length;
        return new Uint8Array(chunk);
      });
      assert.equal(sent, payload.length);
      assert.ok(fs.readFileSync(path.join(ftpRoot, `upload-${login}.bin`)).equals(payload));
      await c.delete(`/upload-${login}.bin`);
      await c.quit();
    }
  } finally {
    proc.kill();
  }
});

// ------------------------------------------------------------------ UDP

test('UDP relay: announcements in, searches out', async () => {
  const sock = createUdpSocket();
  const got: { text: string; address: string }[] = [];
  sock.on('message', (m, r) => got.push({ text: Buffer.from(m).toString(), address: r.address }));
  await new Promise<void>((r) => sock.bind(52021, () => r()));
  sock.addMembership('239.255.255.250');
  const tx = dgram.createSocket('udp4');
  tx.send('NOTIFY * HTTP/1.1\r\nUSN: 00M00A123456789\r\n\r\n', 52021, '127.0.0.1');
  await waitFor(() => got.length, 3000, 'announcement');
  assert.match(got[0].text, /NOTIFY/);
  assert.equal(got[0].address, '127.0.0.1');
  // a search sent through the helper
  const rx = dgram.createSocket('udp4');
  const heard: string[] = [];
  rx.on('message', (m) => heard.push(m.toString()));
  await new Promise<void>((r) => rx.bind(52022, '127.0.0.1', () => r()));
  const msg = new TextEncoder().encode('M-SEARCH * HTTP/1.1\r\n\r\n');
  sock.send(msg, 0, msg.length, 52022, '127.0.0.1');
  await waitFor(() => heard.length, 3000, 'search');
  sock.close();
  tx.close();
  rx.close();
});

// ------------------------------------------------------------------ the app's files

test('serves the app: folder and zip, routes, no way out of the folder', async () => {
  const get = (p: string) =>
    new Promise<{ status: number; body: string; location?: string }>((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port: helperPort, path: p }, (res) => {
          let body = '';
          res.on('data', (d) => (body += d));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body, location: res.headers.location }));
        })
        .on('error', reject);
    });
  assert.equal((await get('/')).location, '/bamlan/');
  assert.match((await get('/bamlan/')).body, /BamLan web test/);
  assert.match((await get('/bamlan/settings')).body, /settings page/);
  assert.match((await get('/bamlan/printer/abc')).body, /BamLan web test/, 'app routes fall back to index.html');
  assert.doesNotMatch((await get('/bamlan/../../../../etc/passwd')).body, /root:/);
  assert.doesNotMatch((await get('/bamlan/%2e%2e/%2e%2e/%2e%2e/etc/passwd')).body, /root:/);
  const zip = zipSync({ 'index.html': strToU8('<p>zipped</p>'), '_expo/static/js/a.js': strToU8('x=1') });
  const files = bridge.unzip(Buffer.from(zip));
  assert.equal(files.get('index.html').toString(), '<p>zipped</p>');
  assert.equal(files.get('_expo/static/js/a.js').toString(), 'x=1');
});

// ------------------------------------------------------------------

async function main() {
  creds = cert();
  const web = path.join(work, 'web');
  fs.mkdirSync(web);
  fs.writeFileSync(path.join(web, 'index.html'), '<title>BamLan web test</title>');
  fs.writeFileSync(path.join(web, 'settings.html'), '<p>settings page</p>');
  const server = await bridge.start({ port: 0, host: '127.0.0.1', web, quiet: true });
  helperPort = server.address().port;
  await findHelper();
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log('  ✓', name);
    } catch (e) {
      failed++;
      console.log('  ✗', name, '\n    ', (e as Error).stack?.split('\n').slice(0, 5).join('\n     '));
    }
  }
  server.close();
  console.log(failed ? `\n${failed} failed` : `\nall ${tests.length} passed`);
  process.exit(failed ? 1 : 0);
}

void main();
void openViaHelper;
