/**
 * FTPS client tests against a real vsftpd set up like a Bambu printer:
 * implicit TLS, and TLS on the data connection with the control session
 * resumed (require_ssl_reuse). A second server allows plain data, like the
 * A1 series.
 *
 * Needs vsftpd and openssl (apt install vsftpd) and root, to add the test user.
 * Run: npm run test:ftps
 */
import assert from 'node:assert/strict';
import { constants } from 'node:crypto';
import { execFileSync, spawn, ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';

import type { ByteStream } from '../src/lib/net/bytes';
import { DataMode, FtpError, FtpsClient, FtpsConfig, parseListLine } from '../src/lib/net/ftps';

const PASSWORD = 'test1234'; // dummy access code
const USER = 'bblp';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bamlan-ftps-'));
const root = path.join(work, 'sd');

// ------------------------------------------------------------------ fixture

function setup() {
  try {
    execFileSync('id', [USER], { stdio: 'ignore' });
  } catch {
    execFileSync('useradd', ['-M', '-s', '/bin/bash', USER]);
  }
  execFileSync('chpasswd', { input: `${USER}:${PASSWORD}\n` });
  // vsftpd changes into the home directory before local_root.
  execFileSync('usermod', ['-d', root, USER]);
  fs.chmodSync(work, 0o755);
  fs.mkdirSync(path.join(root, 'timelapse'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Cable clip v3.gcode.3mf'), randomBytes(48_000));
  fs.writeFileSync(path.join(root, 'timelapse', 'video_2026-11-28_12-00-00.mp4'), randomBytes(3_000_000));
  execFileSync('chown', ['-R', `${USER}`, root]);
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=printer',
    '-keyout', path.join(work, 'key.pem'), '-out', path.join(work, 'cert.pem'),
  ], { stdio: 'ignore' });
  fs.mkdirSync('/var/run/vsftpd/empty', { recursive: true });
}

function startServer(port: number, pasvFrom: number, strict: boolean): ChildProcess {
  const conf = path.join(work, `vsftpd-${port}.conf`);
  fs.writeFileSync(
    conf,
    [
      'listen=YES',
      `listen_port=${port}`,
      'listen_address=127.0.0.1',
      'background=NO',
      'local_enable=YES',
      'write_enable=YES',
      'local_umask=022',
      `local_root=${root}`,
      'anonymous_enable=NO',
      // "/" is the SD card, as on the printer.
      'chroot_local_user=YES',
      'allow_writeable_chroot=YES',
      'seccomp_sandbox=NO',
      'isolate=NO',
      'isolate_network=NO',
      'pasv_enable=YES',
      `pasv_min_port=${pasvFrom}`,
      `pasv_max_port=${pasvFrom + 20}`,
      'ssl_enable=YES',
      'implicit_ssl=YES',
      `rsa_cert_file=${path.join(work, 'cert.pem')}`,
      `rsa_private_key_file=${path.join(work, 'key.pem')}`,
      'force_local_logins_ssl=YES',
      `force_local_data_ssl=${strict ? 'YES' : 'NO'}`,
      `require_ssl_reuse=${strict ? 'YES' : 'NO'}`,
      'ssl_ciphers=HIGH',
      'pam_service_name=vsftpd',
      `vsftpd_log_file=${path.join(work, `vsftpd-${port}.log`)}`,
    ].join('\n') + '\n',
  );
  return spawn('vsftpd', [conf], { stdio: 'ignore' });
}

// ------------------------------------------------------------------ node openers

function wrap(sock: net.Socket): ByteStream {
  let closed = false;
  let closeErr: Error | undefined;
  const closeCbs: ((e?: Error) => void)[] = [];
  const fire = (e?: Error) => {
    if (closed) return;
    closed = true;
    closeErr = e;
    closeCbs.forEach((cb) => cb(e));
  };
  sock.on('error', (e) => fire(e));
  sock.on('close', () => fire());
  return {
    write: (d) => void sock.write(d),
    writeAsync: (d) => new Promise((res, rej) => sock.write(d, (e) => (e ? rej(e) : res()))),
    end: () => new Promise((res) => sock.end(() => res())),
    destroy: () => {
      sock.destroy();
      fire();
    },
    onData: (cb) => sock.on('data', (d) => cb(new Uint8Array(d))),
    onClose: (cb) => (closed ? setTimeout(() => cb(closeErr), 0) : closeCbs.push(cb)),
  };
}

/** Openers like the app's: the data connection resumes the control connection's session, unless told not to. */
function openers(reuse = true): Pick<FtpsConfig, 'openControl' | 'openData'> {
  let session: Buffer | undefined;
  return {
    openControl: (host, port, timeoutMs) =>
      new Promise((resolve, reject) => {
        const s = tls.connect({ host, port, rejectUnauthorized: false, maxVersion: 'TLSv1.2', timeout: timeoutMs }, () => {
          session = s.getSession();
          resolve(wrap(s));
        });
        s.once('error', reject);
      }),
    openData: (host, port, useTls, timeoutMs) =>
      new Promise((resolve, reject) => {
        const s = useTls
          ? tls.connect({ host, port, rejectUnauthorized: false, maxVersion: 'TLSv1.2', session: reuse ? session : undefined })
          : net.connect({ host, port });
        // Like the app: hand the stream over right away; the TLS handshake finishes once the server has the command.
        s.setTimeout(timeoutMs);
        s.once('error', reject);
        resolve(wrap(s));
      }),
  };
}

/**
 * Openers that cache TLS sessions like Android's TLS layer (Conscrypt): every session for
 * host:port is kept, and the OLDEST is offered. `grouped` gives each login its own cache,
 * as the app's patch does (sessionGroup). Session tickets are off, so a session can only be
 * resumed in the server process that made it, as on the X1C (each login is its own process).
 */
const NO_TICKETS = {
  rejectUnauthorized: false,
  maxVersion: 'TLSv1.2' as const,
  secureOptions: constants.SSL_OP_NO_TICKET,
};

function androidLikeOpeners(grouped: boolean): Pick<FtpsConfig, 'openControl' | 'openData'> {
  const shared: Buffer[] = [];
  const groups = new WeakMap<ByteStream, Buffer[]>();
  const connect = (host: string, port: number, cache: Buffer[]) =>
    new Promise<tls.TLSSocket>((resolve, reject) => {
      const s = tls.connect({ ...NO_TICKETS, host, port, session: cache[0] }, () => {
        const sess = s.getSession();
        if (!s.isSessionReused() && sess) cache.push(sess);
        resolve(s);
      });
      s.once('error', reject);
    });
  return {
    openControl: async (host, port) => {
      const cache = grouped ? [] : shared;
      const stream = wrap(await connect(host, port, cache));
      groups.set(stream, cache);
      return stream;
    },
    openData: (host, port, useTls, timeoutMs, control) =>
      new Promise((resolve, reject) => {
        if (!useTls) return reject(new Error('tls only'));
        const cache = groups.get(control) ?? shared;
        const s = tls.connect({ ...NO_TICKETS, host, port, session: cache[0] });
        s.setTimeout(timeoutMs);
        s.once('error', reject);
        resolve(wrap(s));
      }),
  };
}

const cfg = (port: number, extra: Partial<FtpsConfig> = {}): FtpsConfig => ({
  host: '127.0.0.1',
  port,
  password: PASSWORD,
  timeoutMs: 4000,
  ...openers(),
  ...extra,
});

// ------------------------------------------------------------------ tests

const tests: [string, () => Promise<void> | void][] = [];
const test = (n: string, f: () => Promise<void> | void) => tests.push([n, f]);

test('parses Bambu LIST lines: dirs, sizes, spaces in names, dates', () => {
  const now = new Date(2026, 10, 28, 20, 0);
  assert.deepEqual(parseListLine('drwxr-xr-x    2 0        0            4096 Nov 28 12:34 timelapse', now), {
    name: 'timelapse',
    isDir: true,
    size: 4096,
    modified: new Date(2026, 10, 28, 12, 34),
  });
  const f = parseListLine('-rw-r--r--    1 0        0          48000 Jan 02  2025 Cable  clip v3.gcode.3mf', now)!;
  assert.equal(f.name, 'Cable  clip v3.gcode.3mf');
  assert.equal(f.size, 48000);
  assert.deepEqual(f.modified, new Date(2025, 0, 2));
  // A date "in the future" without a year belongs to last year.
  assert.equal(parseListLine('-rw-r--r-- 1 0 0 1 Dec 30 10:00 a.mp4', now)!.modified!.getFullYear(), 2025);
  assert.equal(parseListLine('total 12', now), null);
});

test('TLS data with session reuse: list, download, upload, delete', async () => {
  const c = await FtpsClient.open(cfg(2990), ['tls']);
  assert.equal(c.mode, 'tls');
  const top = await c.list('/');
  assert.deepEqual(
    top.map((e) => [e.name, e.isDir]).sort(),
    [
      ['Cable clip v3.gcode.3mf', false],
      ['timelapse', true],
    ],
  );
  const videos = await c.list('/timelapse');
  assert.equal(videos[0].size, 3_000_000);

  const parts: Uint8Array[] = [];
  let progress = 0;
  const n = await c.download('/timelapse/' + videos[0].name, (d) => void parts.push(d), (b) => (progress = b));
  assert.equal(n, 3_000_000);
  assert.equal(progress, 3_000_000);
  assert.ok(Buffer.concat(parts).equals(fs.readFileSync(path.join(root, 'timelapse', videos[0].name))));

  // A firmware-sized upload in chunks, as the app sends it.
  const payload = randomBytes(5_000_000);
  let off = 0;
  const sent = await c.upload('/offline-ota-test_v01.02.03.04.zip', async () => {
    if (off >= payload.length) return null;
    const chunk = payload.subarray(off, off + 128 * 1024);
    off += chunk.length;
    return new Uint8Array(chunk);
  });
  assert.equal(sent, payload.length);
  assert.ok(fs.readFileSync(path.join(root, 'offline-ota-test_v01.02.03.04.zip')).equals(payload));

  await c.delete('/offline-ota-test_v01.02.03.04.zip');
  assert.equal(fs.existsSync(path.join(root, 'offline-ota-test_v01.02.03.04.zip')), false);
  await c.quit();
});

test('the server really insists on session reuse (fresh TLS data connection fails)', async () => {
  const c = await FtpsClient.connect(cfg(2990, openers(false)), 'tls');
  await assert.rejects(c.list('/'));
  c.close();
});

test('a second login works: each login has its own TLS session cache (Android, X1C)', async () => {
  // The bug seen on an X1C: with one shared cache, Android offers the first login's session to
  // the second login's data connection, but each login runs in a new server process.
  const shared = androidLikeOpeners(false);
  const first = await FtpsClient.connect(cfg(2990, shared), 'tls');
  await first.list('/');
  await first.quit();
  const second = await FtpsClient.connect(cfg(2990, shared), 'tls');
  await assert.rejects(second.list('/'), 'the shared cache reproduces the bug');
  second.close();

  const grouped = androidLikeOpeners(true);
  for (let i = 0; i < 3; i++) {
    const c = await FtpsClient.connect(cfg(2990, grouped), 'tls');
    assert.ok((await c.list('/')).length > 0, `login ${i + 1}`);
    await c.quit();
  }
});

test('tries modes in order and keeps the one that works', async () => {
  const t0 = Date.now();
  const c = await FtpsClient.open(cfg(2990, { timeoutMs: 1500 }), ['plain', 'clear', 'tls'] as DataMode[]);
  assert.equal(c.mode, 'tls');
  assert.ok(Date.now() - t0 < 12_000, 'wrong modes fail fast');
  c.close();
});

test('A1-style server: plain data after PROT C', async () => {
  const c = await FtpsClient.open(cfg(2991), ['clear']);
  const top = await c.list('/');
  assert.ok(top.some((e) => e.name === 'timelapse'));
  c.close();
});

test('wrong access code fails at once with 530, without trying other modes', async () => {
  const t0 = Date.now();
  await assert.rejects(FtpsClient.open(cfg(2990, { password: 'wrong123' }), ['tls', 'plain', 'clear']), (e) => {
    assert.ok(e instanceof FtpError);
    assert.equal(e.code, 530);
    return true;
  });
  assert.ok(Date.now() - t0 < 8000);
});

// ------------------------------------------------------------------ run

setup();
const servers = [startServer(2990, 31000, true), startServer(2991, 31100, false)];
await new Promise((r) => setTimeout(r, 800));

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
servers.forEach((s) => s.kill());
console.log(failed ? `\n${failed} failed (logs in ${work})` : `\nall ${tests.length} passed`);
process.exit(failed ? 1 : 0);
