/**
 * The shared SD card connection (one FTP session per printer, reused, closed
 * when idle, reopened after the printer drops it) against a tiny in-process
 * FTP server, plus the path helpers and the demo card. No root or vsftpd
 * needed: the server speaks plain FTP, like an A1 after PROT C.
 *
 * Run: npm run test:sdcard
 */
import assert from 'node:assert/strict';
import net from 'node:net';

import type { PrinterConfig } from '../src/lib/bambu/connection';
import {
  baseName,
  DemoSdCard,
  FtpsOpeners,
  FtpsSdCard,
  joinPath,
  kindOf,
  mimeOf,
  parentOf,
  sdErrorText,
  sortEntries,
} from '../src/lib/bambu/sdcard';
import type { ByteStream } from '../src/lib/net/bytes';
import { DataMode, dataModesFor, FtpError } from '../src/lib/net/ftps';

const PASSWORD = 'test1234'; // dummy access code

// ------------------------------------------------------------------ fake printer

interface Fake {
  port: number;
  files: Map<string, Buffer>;
  logins: number;
  commands: string[];
  /** Drops every open control connection, like a printer timing out an idle session. */
  dropAll(): void;
  close(): Promise<void>;
}

async function fakePrinter(): Promise<Fake> {
  const files = new Map<string, Buffer>([
    ['/Cable clip.gcode.3mf', Buffer.alloc(3000, 1)],
    ['/timelapse/video_2026-11-28_12-00-00.mp4', Buffer.alloc(200_000, 2)],
  ]);
  const sockets = new Set<net.Socket>();
  const fake: Fake = {
    port: 0,
    files,
    logins: 0,
    commands: [],
    dropAll: () => sockets.forEach((s) => s.destroy()),
    close: () => new Promise((r) => server.close(() => r())),
  };

  const server = net.createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    sock.on('error', () => {});
    let cwd = '/';
    let pending: Promise<net.Socket> | null = null;
    let buf = '';
    const say = (line: string) => sock.write(line + '\r\n');
    const listing = (dir: string) => {
      const names = new Map<string, { size: number; dir: boolean }>();
      for (const [p, data] of files) {
        if (!p.startsWith(dir === '/' ? '/' : dir + '/')) continue;
        const rest = p.slice(dir === '/' ? 1 : dir.length + 1);
        const [first, ...more] = rest.split('/');
        names.set(first, more.length ? { size: 4096, dir: true } : { size: data.length, dir: false });
      }
      return [...names]
        .map(
          ([n, e]) => `${e.dir ? 'd' : '-'}rw-r--r--    1 0        0 ${String(e.size).padStart(12)} Nov 28 12:00 ${n}`,
        )
        .join('\r\n');
    };
    const passive = () => {
      let accept!: (s: net.Socket) => void;
      pending = new Promise((r) => (accept = r));
      const ds = net.createServer((d) => {
        ds.close();
        accept(d);
      });
      ds.listen(0, '127.0.0.1', () => {
        const p = (ds.address() as net.AddressInfo).port;
        say(`227 Entering Passive Mode (127,0,0,1,${p >> 8},${p & 255}).`);
      });
    };
    const withData = async (fn: (d: net.Socket) => Promise<void>) => {
      if (!pending) return say('425 Use PASV first.');
      const dp = pending;
      pending = null;
      say('150 Here it comes.');
      const d = await dp;
      await fn(d);
      say('226 Transfer complete.');
    };
    const abs = (p: string) => (p.startsWith('/') ? p : joinPath(cwd, p));

    const handle = async (line: string) => {
      const [cmd, ...rest] = line.split(' ');
      const arg = rest.join(' ');
      fake.commands.push(cmd);
      switch (cmd) {
        case 'USER':
          return say('331 Password please.');
        case 'PASS':
          if (arg !== PASSWORD) return say('530 Login incorrect.');
          fake.logins++;
          return say('230 Login successful.');
        case 'TYPE':
        case 'PBSZ':
        case 'PROT':
          return say('200 OK.');
        case 'CWD': {
          const dir = abs(arg).replace(/\/+$/, '') || '/';
          const exists = dir === '/' || [...files.keys()].some((p) => p.startsWith(dir + '/'));
          if (!exists) return say('550 No such folder.');
          cwd = dir;
          return say('250 OK.');
        }
        case 'PASV':
          return passive();
        case 'LIST':
          return withData(async (d) => {
            await new Promise<void>((r) => d.end(listing(cwd) + '\r\n', () => r()));
          });
        case 'RETR': {
          const data = files.get(abs(arg));
          if (!data) return say('550 No such file.');
          return withData(async (d) => {
            await new Promise<void>((r) => d.end(data, () => r()));
          });
        }
        case 'STOR':
          return withData(
            (d) =>
              new Promise<void>((r) => {
                const parts: Buffer[] = [];
                d.on('data', (c: Buffer) => parts.push(c));
                d.on('end', () => {
                  files.set(abs(arg), Buffer.concat(parts));
                  r();
                });
              }),
          );
        case 'DELE':
          if (!files.delete(abs(arg))) return say('550 No such file.');
          return say('250 Deleted.');
        case 'AVBL':
          return say('213 1073741824');
        case 'QUIT':
          say('221 Bye.');
          return sock.end();
        default:
          return say('502 Not implemented.');
      }
    };

    // One command at a time, like vsftpd.
    let chain = Promise.resolve();
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
        chain = chain.then(async () => {
          await handle(line);
        });
      }
    });
    say('220 Bambu Lab FTP (fake).');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  fake.port = (server.address() as net.AddressInfo).port;
  return fake;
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
    onData: (cb) => sock.on('data', (d: Buffer) => cb(new Uint8Array(d))),
    onClose: (cb) => (closed ? setTimeout(() => cb(closeErr), 0) : closeCbs.push(cb)),
  };
}

const connect = (host: string, port: number) =>
  new Promise<ByteStream>((resolve, reject) => {
    const s = net.connect({ host, port }, () => resolve(wrap(s)));
    s.once('error', reject);
  });

/** The control "port 990" is the fake's port; data connections go where PASV says. */
const openersFor = (fake: Fake): FtpsOpeners => ({
  openControl: (host) => connect(host, fake.port),
  openData: (host, port) => connect(host, port),
});

const config = (password = PASSWORD): PrinterConfig => ({
  id: 'p1',
  name: 'Test',
  host: '127.0.0.1',
  serial: '00M00TEST000000', // dummy serial
  accessCode: password,
  model: 'A1', // the fake speaks plain data, whatever PROT says
  cameraMode: 'off',
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ tests

const tests: [string, () => Promise<void> | void][] = [];
const test = (n: string, f: () => Promise<void> | void) => tests.push([n, f]);

test('one connection for many operations, closed with QUIT when idle', async () => {
  const fake = await fakePrinter();
  const sd = new FtpsSdCard(config(), () => 'A1', openersFor(fake), 300);
  const [root, videos, free] = await Promise.all([sd.list('/'), sd.list('/timelapse'), sd.freeSpace()]);
  assert.deepEqual(
    sortEntries(root).map((e) => e.name),
    ['timelapse', 'Cable clip.gcode.3mf'],
  );
  assert.equal(videos[0].size, 200_000);
  assert.equal(free, 1073741824);
  assert.equal(fake.logins, 1, 'parallel calls share one login');

  const parts: Uint8Array[] = [];
  let progress = 0;
  const n = await sd.download(
    '/timelapse/' + videos[0].name,
    (c) => void parts.push(c),
    (b) => (progress = b),
  );
  assert.equal(n, 200_000);
  assert.equal(progress, 200_000);
  assert.equal(
    parts.reduce((a, c) => a + c.length, 0),
    200_000,
  );
  assert.equal(fake.logins, 1);

  await wait(500);
  assert.ok(fake.commands.includes('QUIT'), 'idle session closed');
  await sd.list('/');
  assert.equal(fake.logins, 2, 'a new session after the idle close');
  sd.cancel();
  await fake.close();
});

test('opening: steps for the screen, one listing, and the mode that worked is remembered', async () => {
  const fake = await fakePrinter();
  const saved = new Map<string, DataMode>([['p1', 'plain']]);
  const memory = { get: (id: string) => saved.get(id), set: (id: string, m: DataMode) => void saved.set(id, m) };
  const sd = new FtpsSdCard(config(), () => 'X1C', openersFor(fake), 300, memory);
  const steps: (string | null)[] = [];
  const stop = sd.subscribeStatus((st) => steps.push(st));
  const root = await sd.list('/');
  assert.ok(root.some((e) => e.name === 'timelapse'));
  assert.equal(fake.commands.filter((c) => c === 'LIST').length, 1, 'the probe listing is reused');
  assert.equal(saved.get('p1'), 'plain', 'the remembered mode is tried first');
  assert.deepEqual(steps, [null, 'Connecting to the printer…', 'Logging in…', 'Reading the card…', null]);
  await sd.list('/');
  assert.equal(fake.commands.filter((c) => c === 'LIST').length, 2, 'later listings are fresh');
  stop();
  sd.cancel();
  await fake.close();
  // Modes that fail fast come before ones that fail by going silent.
  assert.deepEqual(dataModesFor('A1MINI'), ['clear', 'plain', 'tls']);
  assert.deepEqual(dataModesFor('X1C'), ['tls', 'clear', 'plain']);
});

test('upload in chunks, then delete', async () => {
  const fake = await fakePrinter();
  const sd = new FtpsSdCard(config(), () => 'A1', openersFor(fake));
  const payload = Buffer.alloc(600_000, 7);
  let off = 0;
  const sent = await sd.upload('/X1C_offline_01.02.03.04.zip', async () => {
    if (off >= payload.length) return null;
    const c = payload.subarray(off, off + 128 * 1024);
    off += c.length;
    return new Uint8Array(c);
  });
  assert.equal(sent, payload.length);
  // The fake stores the file once the data connection ends; the 226 comes after.
  assert.ok(fake.files.get('/X1C_offline_01.02.03.04.zip')?.equals(payload));
  await sd.delete('/X1C_offline_01.02.03.04.zip');
  assert.equal(fake.files.has('/X1C_offline_01.02.03.04.zip'), false);
  await assert.rejects(sd.delete('/nope.zip'), (e) => e instanceof FtpError && e.code === 550);
  sd.cancel();
  await fake.close();
});

test('a session the printer dropped is reopened once for a listing', async () => {
  const fake = await fakePrinter();
  const sd = new FtpsSdCard(config(), () => 'A1', openersFor(fake));
  await sd.list('/');
  fake.dropAll();
  await wait(50);
  const again = await sd.list('/timelapse');
  assert.equal(again.length, 1);
  assert.equal(fake.logins, 2);
  sd.cancel();
  await fake.close();
});

test('wrong access code: one attempt, 530, readable message', async () => {
  const fake = await fakePrinter();
  const sd = new FtpsSdCard(config('wrong123'), () => 'A1', openersFor(fake));
  const err = await sd.list('/').catch((e) => e);
  assert.ok(err instanceof FtpError);
  assert.equal(err.code, 530);
  assert.equal(sdErrorText(err), 'The printer refused the access code.');
  assert.equal(fake.commands.filter((c) => c === 'PASS').length, 1, 'other data modes not tried');
  sd.cancel();
  await fake.close();
});

test('no printer there: readable message', async () => {
  const sd = new FtpsSdCard(config(), () => 'A1', {
    openControl: () => Promise.reject(new Error("Can't reach 10.0.0.9:990")),
    openData: () => Promise.reject(new Error('unused')),
  });
  const err = await sd.list('/').catch((e) => e);
  assert.match(sdErrorText(err), /Couldn’t reach the SD card/);
});

test('paths, sorting and file kinds', () => {
  const d = (name: string, isDir: boolean, t: number) => ({ name, isDir, size: 1, modified: new Date(t) });
  assert.deepEqual(
    sortEntries([d('b.mp4', false, 1), d('timelapse', true, 0), d('a.3mf', false, 5), d('cache', true, 9)]).map(
      (e) => e.name,
    ),
    ['cache', 'timelapse', 'a.3mf', 'b.mp4'],
  );
  assert.equal(parentOf('/timelapse/thumbnail'), '/timelapse');
  assert.equal(parentOf('/timelapse/'), '/');
  assert.equal(parentOf('/'), '/');
  assert.equal(baseName('/timelapse/a b.mp4'), 'a b.mp4');
  assert.equal(joinPath('/', 'cache'), '/cache');
  assert.equal(joinPath('/timelapse', 'x.mp4'), '/timelapse/x.mp4');
  assert.equal(kindOf({ name: 'video.MP4', isDir: false }), 'video');
  assert.equal(kindOf({ name: 'Benchy.gcode.3mf', isDir: false }), 'model');
  assert.equal(kindOf({ name: 'cache', isDir: true }), 'folder');
  assert.equal(kindOf({ name: 'core.bin', isDir: false }), 'other');
  assert.equal(mimeOf('a.jpg'), 'image/jpeg');
  assert.equal(mimeOf('a.bin'), 'application/octet-stream');
});

test('demo card: browse, pretend download, upload shows up, delete', async () => {
  const sd = new DemoSdCard();
  const root = await sd.list('/');
  assert.ok(root.some((e) => e.name === 'timelapse' && e.isDir));
  const videos = await sd.list('/timelapse');
  const video = videos.find((e) => !e.isDir)!;
  let last = 0;
  const n = await sd.download(
    '/timelapse/' + video.name,
    () => {},
    (b) => (last = b),
  );
  assert.equal(n, video.size);
  assert.equal(last, video.size);

  let chunks = 3;
  await sd.upload('/X1C_demo.zip', async () => (chunks-- > 0 ? new Uint8Array(1000) : null));
  assert.equal((await sd.list('/')).find((e) => e.name === 'X1C_demo.zip')?.size, 3000);
  await sd.delete('/X1C_demo.zip');
  assert.ok(!(await sd.list('/')).some((e) => e.name === 'X1C_demo.zip'));
  await assert.rejects(sd.list('/nope'), (e) => e instanceof FtpError && e.code === 550);

  const running = sd.download('/timelapse/' + video.name, () => {});
  setTimeout(() => sd.cancel(), 150);
  await assert.rejects(running);
});

// ------------------------------------------------------------------ run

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
console.log(failed ? `\n${failed} failed` : `\nall ${tests.length} passed`);
process.exit(failed ? 1 : 0);
