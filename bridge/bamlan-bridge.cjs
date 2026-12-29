#!/usr/bin/env node
/**
 * BamLan helper: lets the browser version of BamLan (protofox.at/bamlan, or this helper's
 * own page) reach Bambu Lab printers on the local network. Browsers can't open the
 * printers' TLS connections (MQTT 8883, FTPS 990 + data, camera 322/6000) or listen for
 * their UDP announcements, so the page asks this helper over a WebSocket and it does the
 * networking: TLS to the printer (its certificate is self-signed, so not checked), with
 * FTPS data connections resuming their login's TLS session, plain TCP for rtsp:// cameras,
 * and the SSDP announcements on UDP 2021.
 *
 * Safety: only private-network destinations (10/8, 172.16/12, 192.168/16, 169.254/16,
 * 100.64/10, loopback, IPv6 ULA/link-local), and only pages from allowed origins (protofox.at,
 * this helper's own page, localhost) may use it. By default it listens on 127.0.0.1 only.
 *
 * Node 20+, no dependencies. `node bamlan-bridge.cjs --help`.
 */
'use strict';

const http = require('node:http');
const net = require('node:net');
const tls = require('node:tls');
const dgram = require('node:dgram');
const dns = require('node:dns');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const os = require('node:os');
const { EventEmitter } = require('node:events');

const VERSION = '0.0.0-dev';
const PROTOCOL = 1;
const MAX_FRAME = 64 * 1024 * 1024;
const DEFAULT_ORIGINS = ['https://protofox.at', 'https://www.protofox.at'];

// ---------------------------------------------------------------------------
// Options

function parseArgs(argv) {
  const o = {
    port: Number(process.env.BAMLAN_PORT) || 7373,
    host: process.env.BAMLAN_HOST || '127.0.0.1',
    web: process.env.BAMLAN_WEB || '',
    origins: (process.env.BAMLAN_ALLOW_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean),
    quiet: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--port' || a === '-p') o.port = Number(next());
    else if (a === '--host') o.host = next();
    else if (a === '--lan') o.host = '0.0.0.0';
    else if (a === '--web') o.web = next();
    else if (a === '--allow-origin') o.origins.push(next());
    else if (a === '--quiet' || a === '-q') o.quiet = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--version' || a === '-v') o.version = true;
  }
  return o;
}

const HELP = `BamLan helper ${VERSION}: lets BamLan in a browser reach your printers.

  bamlan-bridge [--lan] [--port 7373] [--allow-origin https://example.com]

  --lan              Listen on the whole network (others open http://<this computer>:7373),
                     not only on this computer.
  --host <address>   Listen on this address (default 127.0.0.1).
  --port <port>      Port (default 7373).
  --web <folder>     Serve the app from this folder instead of the built-in copy.
  --allow-origin <o> Also allow pages from this origin (besides protofox.at and this helper).
  --quiet            Log only errors.

Then open https://protofox.at/bamlan (or http://127.0.0.1:7373) and add your printers.
`;

// ---------------------------------------------------------------------------
// Logging

let QUIET = false;
const stamp = () => new Date().toTimeString().slice(0, 8);
const log = (...a) => {
  if (!QUIET) console.log(stamp(), ...a);
};
const warn = (...a) => console.warn(stamp(), ...a);

// ---------------------------------------------------------------------------
// Which destinations and pages are allowed

function ipv4Private(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !(n >= 0 && n <= 255))) return false;
  return (
    p[0] === 10 ||
    p[0] === 127 ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) ||
    (p[0] === 169 && p[1] === 254) ||
    (p[0] === 100 && p[1] >= 64 && p[1] <= 127)
  );
}

function ipPrivate(ip) {
  if (net.isIPv4(ip)) return ipv4Private(ip);
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    if (l === '::1') return true;
    const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(l);
    if (m) return ipv4Private(m[1]);
    return /^f[cd]/.test(l) || /^fe[89ab]/.test(l);
  }
  return false;
}

/** Resolves the host and checks that it's on the local network. */
function resolvePrivate(host) {
  return new Promise((resolve, reject) => {
    if (net.isIP(host)) {
      return ipPrivate(host) ? resolve(host) : reject(new Error(`${host} isn't on the local network`));
    }
    dns.lookup(host, { all: true }, (err, addrs) => {
      if (err) return reject(new Error(`Can't find ${host}`));
      const ok = addrs.find((a) => ipPrivate(a.address));
      if (!ok) return reject(new Error(`${host} isn't on the local network`));
      resolve(ok.address);
    });
  });
}

function originAllowed(origin, hostHeader, extra) {
  if (!origin) return true; // not a browser page (curl, tests): it could reach the printers itself
  if (origin === 'null') return false;
  let u;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (DEFAULT_ORIGINS.includes(origin) || extra.includes(origin)) return true;
  if (hostHeader && u.host === hostHeader) return true; // this helper's own page
  return (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]') && /^https?:$/.test(u.protocol);
}

// ---------------------------------------------------------------------------
// A small WebSocket server side (RFC 6455): text and binary messages, ping, close.

class Ws extends EventEmitter {
  constructor(socket, head) {
    super();
    this.socket = socket;
    this.buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
    this.parts = [];
    this.partOp = 0;
    this.closed = false;
    socket.setNoDelay(true);
    socket.on('data', (d) => this.feed(d));
    socket.on('close', () => this.gone());
    socket.on('error', () => this.gone());
    if (this.buf.length) setImmediate(() => this.feed(Buffer.alloc(0)));
  }
  gone() {
    if (this.closed) return;
    this.closed = true;
    this.emit('close');
  }
  feed(d) {
    if (d.length) this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      let len = b1 & 0x7f;
      let o = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        o = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        const big = this.buf.readBigUInt64BE(2);
        if (big > BigInt(MAX_FRAME)) return this.fail(1009);
        len = Number(big);
        o = 10;
      }
      const masked = (b1 & 0x80) !== 0;
      if (!masked) return this.fail(1002); // browsers always mask
      if (len > MAX_FRAME) return this.fail(1009);
      if (this.buf.length < o + 4 + len) return;
      const mask = this.buf.subarray(o, o + 4);
      const data = Buffer.from(this.buf.subarray(o + 4, o + 4 + len));
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      this.buf = this.buf.subarray(o + 4 + len);
      this.frame(b0 & 0x80, b0 & 0x0f, data);
      if (this.closed) return;
    }
  }
  frame(fin, op, data) {
    if (op === 0x8) {
      this.send(data.subarray(0, 2), 0x8);
      this.socket.end();
      return this.gone();
    }
    if (op === 0x9) return void this.send(data, 0xa);
    if (op === 0xa) return;
    if (op === 0x1 || op === 0x2) {
      this.partOp = op;
      this.parts = [data];
    } else if (op === 0x0) this.parts.push(data);
    else return this.fail(1002);
    if (!fin) return;
    const msg = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts);
    this.parts = [];
    if (this.partOp === 0x1) {
      let m;
      try {
        m = JSON.parse(msg.toString('utf8'));
      } catch {
        return;
      }
      this.emit('json', m);
    } else this.emit('binary', msg);
  }
  /** Returns false when the socket's buffer is full (wait for 'drain'). */
  send(data, op = 0x2) {
    if (this.closed) return true;
    const len = data.length;
    const head = len < 126 ? Buffer.alloc(2) : len < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
    head[0] = 0x80 | op;
    if (len < 126) head[1] = len;
    else if (len < 65536) {
      head[1] = 126;
      head.writeUInt16BE(len, 2);
    } else {
      head[1] = 127;
      head.writeBigUInt64BE(BigInt(len), 2);
    }
    this.socket.cork();
    this.socket.write(head);
    const ok = this.socket.write(data);
    this.socket.uncork();
    return ok;
  }
  json(obj) {
    return this.send(Buffer.from(JSON.stringify(obj)), 0x1);
  }
  close(code = 1000) {
    if (this.closed) return;
    const b = Buffer.alloc(2);
    b.writeUInt16BE(code);
    this.send(b, 0x8);
    this.socket.end();
    setTimeout(() => this.socket.destroy(), 2000).unref();
    this.gone();
  }
  fail(code) {
    this.close(code);
  }
}

function upgrade(req, socket, head) {
  const key = req.headers['sec-websocket-key'];
  if (!key || (req.headers.upgrade || '').toLowerCase() !== 'websocket') {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    return null;
  }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  return new Ws(socket, head);
}

// ---------------------------------------------------------------------------
// TCP / TLS relay

/** FTPS: the TLS session of each login (group), resumed by its data connections. */
const sessions = new Map();
const sessionAge = new Map();
setInterval(() => {
  const old = Date.now() - 30 * 60 * 1000;
  for (const [g, t] of sessionAge) if (t < old) (sessions.delete(g), sessionAge.delete(g));
}, 60 * 1000).unref();

let nextId = 1;

async function relay(ws, q, client) {
  const id = nextId++;
  const host = q.get('host') || '';
  const port = Number(q.get('port'));
  const useTls = q.get('tls') === '1';
  const timeout = Math.min(Math.max(Number(q.get('timeout')) || 10000, 1000), 60000);
  const group = q.get('group') || '';
  const label = `#${id} ${host}:${port}${useTls ? '' : ' (plain)'}${group ? ` [${group.slice(0, 18)}]` : ''}`;
  if (!(port > 0 && port < 65536)) {
    ws.json({ t: 'error', message: 'Bad port' });
    return ws.close(1008);
  }
  let address;
  try {
    address = await resolvePrivate(host);
  } catch (e) {
    warn(`${label}: refused, ${e.message} (asked by ${client})`);
    ws.json({ t: 'error', message: e.message });
    return ws.close(1008);
  }
  if (ws.closed) return;
  const opts = { host: address, port, servername: net.isIP(host) ? undefined : host };
  let sock;
  if (useTls) {
    if (q.get('new') === '1') sessions.delete(group);
    const session = group ? sessions.get(group) : undefined;
    sock = tls.connect({
      ...opts,
      rejectUnauthorized: false,
      ...(q.get('tls12') === '1' ? { maxVersion: 'TLSv1.2' } : {}),
      ...(session ? { session } : {}),
    });
    if (group) {
      sock.on('session', (s) => {
        if (!sessions.has(group) || q.get('new') === '1') {
          sessions.set(group, s);
          sessionAge.set(group, Date.now());
        }
      });
    }
  } else sock = net.connect(opts);
  const started = Date.now();
  let open = false;
  const timer = setTimeout(() => {
    if (open) return;
    ws.json({ t: 'error', message: `Can't reach ${host}:${port}` });
    sock.destroy();
    ws.close(1000);
  }, timeout);
  sock.once(useTls ? 'secureConnect' : 'connect', () => {
    clearTimeout(timer);
    open = true;
    const reused = useTls ? sock.isSessionReused() : false;
    if (useTls && group && !sessions.has(group)) {
      const s = sock.getSession();
      if (s) {
        sessions.set(group, s);
        sessionAge.set(group, Date.now());
      }
    }
    log(`${label}: open in ${Date.now() - started} ms${reused ? ', session resumed' : ''}`);
    ws.json({ t: 'open', reused });
    sock.on('data', (d) => {
      if (!ws.send(d)) {
        sock.pause();
        ws.socket.once('drain', () => sock.resume());
      }
    });
  });
  sock.on('error', (e) => {
    clearTimeout(timer);
    if (!open) warn(`${label}: ${e.code || ''} ${e.message}`);
    ws.json({ t: 'error', message: open ? e.message : `${e.code === 'ECONNREFUSED' ? 'Refused by' : "Can't reach"} ${host}:${port}` });
    ws.close(1000);
  });
  sock.on('close', () => {
    clearTimeout(timer);
    if (open) log(`${label}: closed`);
    ws.json({ t: 'closed' });
    ws.close(1000);
  });
  ws.on('binary', (d) => {
    if (!open) return;
    if (!sock.write(d)) {
      ws.socket.pause();
      sock.once('drain', () => ws.socket.resume());
    }
  });
  ws.on('json', (m) => {
    if (m && m.t === 'end') sock.end();
  });
  ws.on('close', () => {
    clearTimeout(timer);
    sock.destroy();
  });
}

// ---------------------------------------------------------------------------
// UDP: the printers' SSDP announcements (port 2021), one socket per port for all pages.

const udpPorts = new Map();

function udpSocket(port) {
  let u = udpPorts.get(port);
  if (u) return u;
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  u = { sock, subs: new Set(), ready: false, error: null, groups: new Set() };
  udpPorts.set(port, u);
  sock.on('message', (msg, rinfo) => {
    if (!ipPrivate(rinfo.address)) return;
    const m = { t: 'msg', address: rinfo.address, port: rinfo.port, data: msg.toString('base64') };
    for (const ws of u.subs) ws.json(m);
  });
  sock.on('error', (e) => {
    warn(`UDP ${port}: ${e.message}`);
    u.error = e.message;
    for (const ws of u.subs) ws.json({ t: 'error', message: `UDP ${port}: ${e.message}` });
    udpPorts.delete(port);
    try {
      sock.close();
    } catch {
      // already closed
    }
  });
  sock.bind(port, () => {
    u.ready = true;
    try {
      sock.setBroadcast(true);
    } catch {
      // not allowed here
    }
    log(`UDP ${port}: listening for printers`);
    for (const ws of u.subs) ws.json({ t: 'ready' });
  });
  return u;
}

function udpRelay(ws, q) {
  const port = Number(q.get('port'));
  if (!(port > 0 && port < 65536)) {
    ws.json({ t: 'error', message: 'Bad port' });
    return ws.close(1008);
  }
  const u = udpSocket(port);
  u.subs.add(ws);
  if (u.ready) ws.json({ t: 'ready' });
  ws.on('json', (m) => {
    if (!m || !udpPorts.has(port)) return;
    if (m.t === 'join' && typeof m.group === 'string' && !u.groups.has(m.group)) {
      try {
        u.sock.addMembership(m.group);
        u.groups.add(m.group);
      } catch (e) {
        log(`UDP ${port}: can't join ${m.group}: ${e.message}`);
      }
    } else if (m.t === 'send' && typeof m.data === 'string') {
      const a = String(m.address || '');
      const multicast = /^2(2[4-9]|3\d)\./.test(a);
      if (!(ipPrivate(a) || a === '255.255.255.255' || multicast)) return;
      u.sock.send(Buffer.from(m.data, 'base64'), Number(m.port), a, () => {});
    }
  });
  ws.on('close', () => {
    u.subs.delete(ws);
    if (!u.subs.size) {
      setTimeout(() => {
        if (u.subs.size || udpPorts.get(port) !== u) return;
        udpPorts.delete(port);
        try {
          u.sock.close();
        } catch {
          // closed
        }
      }, 10000).unref();
    }
  });
}

// ---------------------------------------------------------------------------
// The app's files: --web folder, ./web next to this file, or the copy built into the program.

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};

/** Files of a zip (stored or deflated), by path. */
function unzip(buf) {
  const files = new Map();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    const lstart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(lstart, lstart + csize);
    files.set(name.replace(/^\.?\//, ''), method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw));
  }
  return files;
}

function webFiles(dir) {
  if (dir) return { kind: 'dir', dir: path.resolve(dir) };
  // A web folder next to the script (or next to the program) wins over the built-in copy.
  const beside = path.join(path.dirname(__filename), 'web');
  if (fs.existsSync(path.join(beside, 'index.html'))) return { kind: 'dir', dir: beside };
  try {
    const sea = require('node:sea');
    if (sea.isSea()) return { kind: 'zip', files: unzip(Buffer.from(sea.getAsset('web.zip'))) };
  } catch {
    // not a single executable
  }
  return null;
}

function serveStatic(web, req, res) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/' || url.pathname === '/bamlan') {
    res.writeHead(302, { Location: '/bamlan/' });
    return res.end();
  }
  if (!url.pathname.startsWith('/bamlan/')) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Not found');
  }
  if (!web) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(
      `<!doctype html><meta charset="utf-8"><title>BamLan helper</title><body style="font-family:sans-serif;max-width:36em;margin:3em auto;line-height:1.5">` +
        `<h1>BamLan helper ${VERSION}</h1><p>It's running. Open <a href="https://protofox.at/bamlan">protofox.at/bamlan</a> to control your printers through it.</p>`,
    );
  }
  let rel;
  try {
    rel = decodeURIComponent(url.pathname.slice('/bamlan/'.length));
  } catch {
    rel = '';
  }
  rel = path.posix.normalize('/' + rel).slice(1);
  const candidates = [rel, rel ? `${rel}.html` : '', rel ? `${rel.replace(/\/$/, '')}/index.html` : '', 'index.html'].filter(Boolean);
  for (const c of candidates) {
    let body = null;
    if (web.kind === 'zip') body = web.files.get(c) || null;
    else {
      const f = path.join(web.dir, c);
      if (f.startsWith(web.dir) && fs.existsSync(f) && fs.statSync(f).isFile()) body = fs.readFileSync(f);
    }
    if (!body) continue;
    const type = TYPES[path.extname(c)] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': /\/_expo\/static\//.test('/' + c) ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    return res.end(body);
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
}

// ---------------------------------------------------------------------------

function start(opts = {}) {
  const o = { ...parseArgs([]), ...opts };
  QUIET = !!o.quiet;
  const web = webFiles(o.web);
  const server = http.createServer((req, res) => serveStatic(web, req, res));
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x');
    const origin = req.headers.origin;
    const client = `${origin || 'no origin'} from ${socket.remoteAddress}`;
    if (url.pathname !== '/bridge') {
      socket.end('HTTP/1.1 404 Not Found\r\n\r\n');
      return;
    }
    if (!originAllowed(origin, req.headers.host, o.origins)) {
      warn(`refused a page from ${origin} (start with --allow-origin ${origin} to allow it)`);
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const ws = upgrade(req, socket, head);
    if (!ws) return;
    const q = url.searchParams;
    const op = q.get('op');
    if (op === 'info') {
      ws.json({ t: 'info', app: 'bamlan-bridge', version: VERSION, protocol: PROTOCOL, name: os.hostname(), web: !!web });
      ws.close(1000);
    } else if (op === 'tcp') void relay(ws, q, client);
    else if (op === 'udp') udpRelay(ws, q);
    else {
      ws.json({ t: 'error', message: `Unknown request ${op}` });
      ws.close(1008);
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port, o.host, () => {
      const addr = server.address();
      const shown = o.host === '0.0.0.0' || o.host === '::' ? lanAddresses(addr.port) : [`http://${o.host}:${addr.port}`];
      log(`BamLan helper ${VERSION} on ${shown.join(', ')}${web ? '' : ' (without the app files)'}`);
      log(`Open https://protofox.at/bamlan${web ? ` or ${shown[0]}/bamlan/` : ''} in your browser.`);
      resolve(server);
    });
  });
}

function lanAddresses(port) {
  const out = [];
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${port}`);
  return out.length ? out : [`http://127.0.0.1:${port}`];
}

if (require.main === module) {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) {
    process.stdout.write(HELP);
    process.exit(0);
  }
  if (o.version) {
    console.log(VERSION);
    process.exit(0);
  }
  start(o).catch((e) => {
    console.error(
      e.code === 'EADDRINUSE' ? `Port ${o.port} is in use. Is the helper already running? (--port to pick another)` : e.message,
    );
    process.exit(1);
  });
}

module.exports = { start, originAllowed, ipPrivate, unzip, VERSION };
