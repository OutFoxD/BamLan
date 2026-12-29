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
 * It is a relay into the local network, so it relays as little as possible:
 * - pages: only protofox.at and the helper's own page (Host checked against DNS rebinding)
 * - destinations: private addresses only (not loopback unless --allow-loopback)
 * - ports: the printers' own (TLS 8883 MQTT, 990 FTPS, 322 RTSPS, 6000 camera; plain 554 and
 *   8554 RTSP), FTPS data ports only while that client's FTPS login to that printer is open
 * - UDP: listen on 2021, send only to 2021/1990 (discovery)
 * - limits on message size and connections; bad input never takes the helper down
 * By default it listens on 127.0.0.1 only (--lan for the network). See bridge/README.md.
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
const DEFAULT_ORIGINS = ['https://protofox.at', 'https://www.protofox.at'];

/** Printer ports: MQTT, FTPS control, RTSPS camera (X1/P2/H2), JPEG camera (P1/A1). */
const TLS_PORTS = [8883, 990, 322, 6000];
/** Plain TCP: rtsp:// custom cameras. */
const TCP_PORTS = [554, 8554];
const FTPS_PORTS = [990];
const UDP_LISTEN_PORTS = [2021];
const UDP_SEND_PORTS = [2021, 1990];

/** One WebSocket message (FTPS uploads send 128 KB pieces). */
const MAX_MESSAGE = 16 * 1024 * 1024;
const MAX_DATAGRAM = 2048;
const MAX_PER_CLIENT = 32;
const MAX_TOTAL = 128;
const MAX_GROUPS = 256;

// ---------------------------------------------------------------------------
// Options

const validPort = (p) => Number.isInteger(p) && p > 0 && p < 65536;

function parseArgs(argv) {
  const list = (v) =>
    (v || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  const o = {
    port: Number(process.env.BAMLAN_PORT) || 7373,
    host: process.env.BAMLAN_HOST || '127.0.0.1',
    web: process.env.BAMLAN_WEB || '',
    origins: list(process.env.BAMLAN_ALLOW_ORIGIN),
    hosts: list(process.env.BAMLAN_ALLOW_HOST).map((h) => h.toLowerCase()),
    ports: list(process.env.BAMLAN_ALLOW_PORT).map(Number),
    allowLoopback: process.env.BAMLAN_ALLOW_LOOPBACK === '1',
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
    else if (a === '--allow-host') o.hosts.push(String(next()).toLowerCase());
    else if (a === '--allow-port') o.ports.push(Number(next()));
    else if (a === '--allow-loopback') o.allowLoopback = true;
    else if (a === '--quiet' || a === '-q') o.quiet = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--version' || a === '-v') o.version = true;
  }
  o.ports = o.ports.filter(validPort);
  return o;
}

const HELP = `BamLan helper ${VERSION}: lets BamLan in a browser reach your printers.

  bamlan-bridge [--lan] [--port 7373]

  --lan               Listen on the whole network (others open http://<this computer>:7373),
                      not only on this computer.
  --host <address>    Listen on this address (default 127.0.0.1).
  --port <port>       Port (default 7373).
  --allow-host <name> Also accept this name for the helper's own page (e.g. pi.example.ts.net).
                      IP addresses, localhost, *.local and this computer's name always work.
  --allow-port <port> Also relay to this port (e.g. a custom camera); printer ports always work.
  --allow-origin <o>  Also let pages from this site use the helper (e.g. http://localhost:8081).
  --allow-loopback    Also relay to this computer itself (127.0.0.1), for testing.
  --web <folder>      Serve the app from this folder instead of the built-in copy.
  --quiet             Log only problems.

Then open https://protofox.at/bamlan (or http://127.0.0.1:7373) and add your printers.
`;

// ---------------------------------------------------------------------------
// Logging

let QUIET = false;
const stamp = () => new Date().toTimeString().slice(0, 8);
const log = (...a) => {
  if (!QUIET) console.log(stamp(), ...a);
};
let warned = 0;
let warnWindow = 0;
/** Problems, at most 20 lines a minute (a page could try to flood the log). */
const warn = (...a) => {
  const now = Date.now();
  if (now - warnWindow > 60000) {
    warnWindow = now;
    warned = 0;
  }
  if (++warned <= 20) console.warn(stamp(), ...a);
  else if (warned === 21) console.warn(stamp(), '(more problems this minute not shown)');
};

/** Text from a request, safe to log (no line breaks or control characters). */
const printable = (v, max) => String(v).replace(/[^\x20-\x7e]/g, '?').slice(0, max);

// ---------------------------------------------------------------------------
// Addresses

function ipv4Parts(ip) {
  const p = ip.split('.').map(Number);
  return p.length === 4 && p.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? p : null;
}

/** Private network addresses (not loopback): where printers live. */
function ipPrivate(ip) {
  if (net.isIPv4(ip)) {
    const p = ipv4Parts(ip);
    if (!p) return false;
    return (
      p[0] === 10 ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) ||
      (p[0] === 169 && p[1] === 254) ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127)
    );
  }
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase().replace(/%.*$/, '');
    const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(l);
    if (m) return ipPrivate(m[1]);
    return /^f[cd]/.test(l) || /^fe[89ab]/.test(l);
  }
  return false;
}

function ipLoopback(ip) {
  if (net.isIPv4(ip)) return ip.startsWith('127.');
  const l = String(ip).toLowerCase();
  return l === '::1' || /^::ffff:127\./.test(l);
}

const destinationOk = (ip, cfg) => ipPrivate(ip) || (cfg.allowLoopback && ipLoopback(ip));

/** Resolves the host and checks that it's on the local network; returns the address to use. */
function resolvePrivate(host, cfg) {
  return new Promise((resolve, reject) => {
    const bare = host.replace(/^\[|\]$/g, '');
    if (net.isIP(bare)) {
      return destinationOk(bare, cfg) ? resolve(bare) : reject(new Error(`${host} isn't on the local network`));
    }
    dns.lookup(host, { all: true }, (err, addrs) => {
      if (err) return reject(new Error(`Can't find ${host}`));
      const ok = addrs.find((a) => destinationOk(a.address, cfg));
      if (!ok) return reject(new Error(`${host} isn't on the local network`));
      resolve(ok.address);
    });
  });
}

// ---------------------------------------------------------------------------
// Which pages may use the helper

/**
 * Whether the name in a Host header is one this helper answers to: an IP address,
 * localhost, a .local name, this computer's name, or --allow-host. Any other name means a
 * page whose domain was pointed at this computer (DNS rebinding): not the helper's own page.
 */
function hostNameOk(hostHeader, cfg) {
  if (!hostHeader) return false;
  let name;
  try {
    name = new URL(`http://${hostHeader}`).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return false;
  }
  if (net.isIP(name) || name === 'localhost' || /\.local$/.test(name)) return true;
  const me = os.hostname().toLowerCase();
  return name === me || name === `${me}.local` || cfg.hosts.includes(name);
}

function originAllowed(origin, hostHeader, cfg) {
  if (origin === undefined) return true; // not a browser page (curl, tests): it could reach the printers itself
  if (!origin || origin === 'null') return false;
  let u;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (DEFAULT_ORIGINS.includes(origin) || cfg.origins.includes(origin)) return true;
  // The helper's own page: same host as asked for, and a name the helper really has.
  return (
    u.protocol === 'http:' &&
    !!hostHeader &&
    u.host.toLowerCase() === String(hostHeader).toLowerCase() &&
    hostNameOk(hostHeader, cfg)
  );
}

// ---------------------------------------------------------------------------
// A small WebSocket server side (RFC 6455): text and binary messages, ping, close.

class Ws extends EventEmitter {
  constructor(socket, head) {
    super();
    this.socket = socket;
    this.buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
    this.parts = [];
    this.partsSize = 0;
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
    if (this.closed) return;
    if (d.length) this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      if (b0 & 0x70) return this.close(1002); // no extensions, so no RSV bits
      let len = b1 & 0x7f;
      let o = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        o = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        const big = this.buf.readBigUInt64BE(2);
        if (big > BigInt(MAX_MESSAGE)) return this.close(1009);
        len = Number(big);
        o = 10;
      }
      if (!(b1 & 0x80)) return this.close(1002); // browsers always mask
      if (len + this.partsSize > MAX_MESSAGE) return this.close(1009);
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
    if (op >= 0x8) {
      if (!fin || data.length > 125) return this.close(1002);
      if (op === 0x8) {
        this.send(data.subarray(0, 2), 0x8);
        this.socket.end();
        return this.gone();
      }
      if (op === 0x9) this.send(data, 0xa);
      return;
    }
    if (op === 0x1 || op === 0x2) {
      if (this.parts.length) return this.close(1002); // a new message inside a fragmented one
      this.partOp = op;
    } else if (op !== 0x0 || !this.parts.length) return this.close(1002);
    this.parts.push(data);
    this.partsSize += data.length;
    if (!fin) return;
    const msg = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts);
    this.parts = [];
    this.partsSize = 0;
    try {
      if (this.partOp === 0x1) {
        let m;
        try {
          m = JSON.parse(msg.toString('utf8'));
        } catch {
          return;
        }
        if (m && typeof m === 'object') this.emit('json', m);
      } else this.emit('binary', msg);
    } catch (e) {
      // A bug or bad input in one connection closes that connection, not the helper.
      warn(`closing a connection after an error: ${e && e.message}`);
      this.close(1011);
    }
  }
  /** Returns false when the socket's buffer is full (wait for 'drain'). */
  send(data, op = 0x2) {
    if (this.closed || this.socket.destroyed) return true;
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
}

function upgrade(req, socket, head) {
  const key = req.headers['sec-websocket-key'];
  if (!key || !/^[A-Za-z0-9+/]{22}==$/.test(key) || (req.headers.upgrade || '').toLowerCase() !== 'websocket') {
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
// Connections per client

const perClient = new Map();
let total = 0;

function claim(ip) {
  const n = perClient.get(ip) || 0;
  if (n >= MAX_PER_CLIENT || total >= MAX_TOTAL) return false;
  perClient.set(ip, n + 1);
  total++;
  return true;
}

function release(ip) {
  const n = (perClient.get(ip) || 1) - 1;
  if (n > 0) perClient.set(ip, n);
  else perClient.delete(ip);
  total = Math.max(0, total - 1);
}

// ---------------------------------------------------------------------------
// FTPS logins: a login (control connection) opens a group; its data connections may use
// other ports on the same printer while it's open, and resume its TLS session.

const groups = new Map();

function openGroup(name, address, ip) {
  if (groups.size >= MAX_GROUPS) {
    for (const [k, g] of groups) if (g.open <= 0) groups.delete(k);
    if (groups.size >= MAX_GROUPS) return null;
  }
  const g = { address, ip, open: 0, session: null };
  groups.set(name, g);
  return g;
}

function closeGroup(name, g) {
  g.open--;
  if (g.open <= 0) setTimeout(() => groups.get(name) === g && g.open <= 0 && groups.delete(name), 5000).unref();
}

// ---------------------------------------------------------------------------
// TCP / TLS relay

let nextId = 1;

async function relay(ws, q, client, cfg) {
  const id = nextId++;
  const host = q.get('host') || '';
  const port = Number(q.get('port'));
  const useTls = q.get('tls') === '1';
  const timeout = Math.min(Math.max(Number(q.get('timeout')) || 10000, 1000), 60000);
  const group = q.get('group') || '';
  const isNew = q.get('new') === '1';
  const refuse = (message, quiet) => {
    if (!quiet) warn(`#${id} ${printable(host, 60)}:${printable(q.get('port'), 8)}: refused, ${message} (asked by ${client.label})`);
    ws.json({ t: 'error', message });
    ws.close(1008);
  };
  if (!/^(\[[0-9A-Fa-f:.%]+\]|[A-Za-z0-9.:%-]{1,253})$/.test(host)) return refuse('Bad printer address');
  if (!validPort(port)) return refuse('Bad port');
  if (group && !/^[\w.-]{1,64}$/.test(group)) return refuse('Bad request');

  let address;
  try {
    address = await resolvePrivate(host, cfg);
  } catch (e) {
    return refuse(e.message);
  }
  if (ws.closed) return;

  // Which ports: the printers' own; FTPS data ports only for an open login of this client.
  const control = useTls && cfg.ftpsPorts.includes(port) && !!group && isNew;
  let g = group && !control ? groups.get(group) : undefined;
  if (g && (g.address !== address || g.ip !== client.ip || g.open <= 0)) g = undefined;
  const printerPort =
    control ||
    (useTls ? cfg.tlsPorts.includes(port) : cfg.tcpPorts.includes(port)) ||
    cfg.extraPorts.includes(port) ||
    cfg.anyPort;
  if (!printerPort && !(g && port >= 1024)) {
    return refuse(`Port ${port} isn't a printer port. Start the helper with --allow-port ${port} if you need it.`);
  }
  if (control) {
    g = openGroup(group, address, client.ip);
    if (!g) return refuse('Too many FTPS logins at once');
  }

  if (!claim(client.ip)) return refuse('Too many connections at once', true);
  let released = false;
  const done = () => {
    if (!released) {
      released = true;
      release(client.ip);
    }
  };

  const label = `#${id} ${host}:${port}${useTls ? '' : ' (plain)'}${group ? ` [${group.slice(0, 18)}]` : ''}`;
  const opts = { host: address, port, servername: net.isIP(host) ? undefined : host };
  let sock;
  try {
    if (useTls) {
      sock = tls.connect({
        ...opts,
        rejectUnauthorized: false,
        ...(q.get('tls12') === '1' ? { maxVersion: 'TLSv1.2' } : {}),
        ...(!control && g && g.session ? { session: g.session } : {}),
      });
      if (control) {
        sock.on('session', (s) => {
          if (!g.session) g.session = s;
        });
      }
    } else sock = net.connect(opts);
  } catch (e) {
    done();
    return refuse(e.message);
  }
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
    if (control) {
      g.open++;
      if (!g.session) g.session = sock.getSession() || null;
    }
    const reused = useTls ? sock.isSessionReused() : false;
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
    if (control && open) closeGroup(group, g);
    done();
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
    if (m.t === 'end') sock.end();
  });
  ws.on('close', () => {
    clearTimeout(timer);
    sock.destroy();
    done();
  });
}

// ---------------------------------------------------------------------------
// UDP: the printers' SSDP announcements (port 2021), one socket per port for all pages.

const udpPorts = new Map();

function udpSocket(port, cfg) {
  let u = udpPorts.get(port);
  if (u) return u;
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  u = { sock, subs: new Set(), ready: false, groups: new Set() };
  udpPorts.set(port, u);
  sock.on('message', (msg, rinfo) => {
    if (!destinationOk(rinfo.address, cfg) || msg.length > MAX_DATAGRAM) return;
    const m = { t: 'msg', address: rinfo.address, port: rinfo.port, data: msg.toString('base64') };
    for (const ws of u.subs) ws.json(m);
  });
  sock.on('error', (e) => {
    warn(`UDP ${port}: ${e.message}`);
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

function udpRelay(ws, q, cfg) {
  const port = Number(q.get('port'));
  if (!cfg.udpPorts.includes(port)) {
    ws.json({ t: 'error', message: `UDP port ${String(q.get('port')).slice(0, 8)} isn't the printers' port` });
    return ws.close(1008);
  }
  const u = udpSocket(port, cfg);
  u.subs.add(ws);
  if (u.ready) ws.json({ t: 'ready' });
  ws.on('json', (m) => {
    if (!udpPorts.has(port)) return;
    if (m.t === 'join' && m.group === '239.255.255.250' && !u.groups.has(m.group)) {
      try {
        u.sock.addMembership(m.group);
        u.groups.add(m.group);
      } catch (e) {
        log(`UDP ${port}: can't join ${m.group}: ${e.message}`);
      }
    } else if (m.t === 'send' && typeof m.data === 'string') {
      const a = String(m.address || '');
      const to = Number(m.port);
      const ok = destinationOk(a, cfg) || a === '255.255.255.255' || a === '239.255.255.250';
      if (!cfg.udpSendPorts.includes(to) || !ok) return;
      const data = Buffer.from(m.data.slice(0, MAX_DATAGRAM * 2), 'base64');
      if (!data.length || data.length > MAX_DATAGRAM) return;
      try {
        u.sock.send(data, to, a, () => {});
      } catch (e) {
        log(`UDP ${port}: send to ${a}:${to} failed: ${e.message}`);
      }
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

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  // Other sites can't show the app in a frame and trick clicks onto its buttons.
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

function reply(res, status, type, body, extra = {}) {
  res.writeHead(status, { 'Content-Type': type, ...SECURITY_HEADERS, ...extra });
  res.end(body);
}

function serveStatic(web, req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405, 'text/plain', 'Method not allowed');
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/' || url.pathname === '/bamlan') {
    return reply(res, 302, 'text/plain', '', { Location: '/bamlan/' });
  }
  if (!url.pathname.startsWith('/bamlan/')) return reply(res, 404, 'text/plain', 'Not found');
  if (!web) {
    return reply(
      res,
      200,
      'text/html; charset=utf-8',
      `<!doctype html><meta charset="utf-8"><title>BamLan helper</title><body style="font-family:sans-serif;max-width:36em;margin:3em auto;line-height:1.5">` +
        `<h1>BamLan helper ${VERSION}</h1><p>It's running. Open <a href="https://protofox.at/bamlan">protofox.at/bamlan</a> to control your printers through it.</p>`,
    );
  }
  let rel;
  try {
    rel = decodeURIComponent(url.pathname.slice('/bamlan/'.length));
  } catch {
    return reply(res, 400, 'text/plain', 'Bad request');
  }
  if (/[\\\0]/.test(rel) || rel.length > 512) return reply(res, 400, 'text/plain', 'Bad request');
  rel = path.posix.normalize('/' + rel).slice(1);
  const candidates = [rel, rel ? `${rel}.html` : '', rel ? `${rel.replace(/\/$/, '')}/index.html` : '', 'index.html'].filter(Boolean);
  for (const c of candidates) {
    let body = null;
    if (web.kind === 'zip') body = web.files.get(c) || null;
    else {
      const f = path.resolve(web.dir, c);
      if (!f.startsWith(web.dir + path.sep)) continue;
      try {
        if (fs.statSync(f).isFile()) body = fs.readFileSync(f);
      } catch {
        // not there
      }
    }
    if (!body) continue;
    const type = TYPES[path.extname(c)] || 'application/octet-stream';
    return reply(res, 200, type, req.method === 'HEAD' ? '' : body, {
      'Cache-Control': /\/_expo\/static\//.test('/' + c) ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
  }
  reply(res, 404, 'text/plain', 'Not found');
}

// ---------------------------------------------------------------------------

function start(opts = {}) {
  const o = { ...parseArgs([]), ...opts };
  QUIET = !!o.quiet;
  const cfg = {
    origins: o.origins || [],
    hosts: (o.hosts || []).map((h) => String(h).toLowerCase()),
    extraPorts: (o.ports || []).filter(validPort),
    allowLoopback: !!o.allowLoopback,
    // Tests only: their servers run on random ports.
    anyPort: !!o.anyPort,
    tlsPorts: o.tlsPorts || TLS_PORTS,
    tcpPorts: o.tcpPorts || TCP_PORTS,
    ftpsPorts: o.ftpsPorts || FTPS_PORTS,
    udpPorts: o.udpPorts || UDP_LISTEN_PORTS,
    udpSendPorts: o.udpSendPorts || UDP_SEND_PORTS,
  };
  const web = webFiles(o.web);
  const server = http.createServer((req, res) => {
    try {
      serveStatic(web, req, res);
    } catch (e) {
      warn(`request ${String(req.url).slice(0, 80)}: ${e.message}`);
      if (!res.headersSent) reply(res, 500, 'text/plain', 'Error');
      else res.end();
    }
  });
  server.headersTimeout = 20000;
  server.requestTimeout = 30000;
  server.on('upgrade', (req, socket, head) => {
    try {
      handleUpgrade(req, socket, head, cfg, web);
    } catch (e) {
      warn(`connection: ${e.message}`);
      socket.destroy();
    }
  });
  server.on('clientError', (_e, socket) => socket.destroy());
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

function handleUpgrade(req, socket, head, cfg, web) {
  socket.on('error', () => {});
  const url = new URL(req.url, 'http://x');
  const origin = req.headers.origin;
  if (url.pathname !== '/bridge') {
    socket.end('HTTP/1.1 404 Not Found\r\n\r\n');
    return;
  }
  if (!originAllowed(origin, req.headers.host, cfg)) {
    warn(`refused a page from ${printable(origin, 100)} asking for ${printable(req.headers.host, 100)}`);
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    return;
  }
  const ws = upgrade(req, socket, head);
  if (!ws) return;
  const ip = socket.remoteAddress || '?';
  const client = { ip, label: `${printable(origin || 'no origin', 100)} from ${ip}` };
  const q = url.searchParams;
  const op = q.get('op');
  if (op === 'info') {
    ws.json({ t: 'info', app: 'bamlan-bridge', version: VERSION, protocol: PROTOCOL, name: os.hostname(), web: !!web });
    ws.close(1000);
  } else if (op === 'tcp') {
    relay(ws, q, client, cfg).catch((e) => {
      warn(`relay: ${e.message}`);
      ws.close(1011);
    });
  } else if (op === 'udp') udpRelay(ws, q, cfg);
  else {
    ws.json({ t: 'error', message: 'Unknown request' });
    ws.close(1008);
  }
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
  // Last line of defence: log and keep serving the other connections.
  process.on('uncaughtException', (e) => warn(`unexpected error: ${e && e.stack}`));
  start(o).catch((e) => {
    console.error(
      e.code === 'EADDRINUSE' ? `Port ${o.port} is in use. Is the helper already running? (--port to pick another)` : e.message,
    );
    process.exit(1);
  });
}

module.exports = { start, originAllowed, hostNameOk, ipPrivate, ipLoopback, unzip, VERSION };
