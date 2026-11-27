/**
 * Camera client tests against a GStreamer RTSPS server posing as an X1 camera
 * (TLS, Digest or Basic auth, H.264 over RTP/TCP).
 *
 * Run: npm run test:camera   (needs python3.12 + GStreamer RTSP server, see fake_camera.py)
 */
import assert from 'node:assert/strict';
import { ChildProcess, execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';

import { AccessUnit, H264Depacketizer, parseRtspUrl, parseSdp, startRtsp, StreamOpener } from '../src/lib/camera/rtsp';
import { ByteStream, toBase64 } from '../src/lib/net/bytes';
import { md5Hex } from '../src/lib/net/md5';

const USER = 'bblp';
const CODE = 'a1b2c3d4';
const dir = mkdtempSync(join(tmpdir(), 'bamlan-cam-'));
const cert = join(dir, 'cert.pem');
const key = join(dir, 'key.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=cam', '-keyout', key, '-out', cert], {
  stdio: 'ignore',
});

const opener: StreamOpener = (host, port, useTls, timeoutMs) =>
  new Promise<ByteStream>((resolve, reject) => {
    const s = useTls
      ? tls.connect({ host, port, rejectUnauthorized: false, timeout: timeoutMs })
      : net.connect({ host, port, timeout: timeoutMs });
    s.once(useTls ? 'secureConnect' : 'connect', () => {
      const closeCbs: ((e?: Error) => void)[] = [];
      let closed = false;
      const fire = (e?: Error) => {
        if (closed) return;
        closed = true;
        closeCbs.forEach((cb) => cb(e));
      };
      s.on('close', () => fire());
      s.on('error', (e) => fire(e));
      resolve({
        write: (d) => s.write(d),
        destroy: () => s.destroy(),
        onData: (cb) => s.on('data', (d: Buffer) => cb(new Uint8Array(d))),
        onClose: (cb) => closeCbs.push(cb),
      });
    });
    s.once('error', reject);
  });

function startCamera(port: number, method: 'basic' | 'digest', params: 'inband' | 'sdp'): Promise<ChildProcess> {
  return new Promise((resolve, reject) => {
    const p = spawn('/usr/bin/python3.12', ['test/fake_camera.py', String(port), method, USER, CODE, cert, key, params]);
    let out = '';
    p.stdout.on('data', (d) => {
      out += d;
      if (out.includes('READY')) resolve(p);
    });
    p.stderr.on('data', (d) => (out += d));
    p.on('exit', (c) => reject(new Error('camera exited ' + c + ' ' + out)));
    setTimeout(() => reject(new Error('camera did not start: ' + out)), 15000);
  });
}

function collect(url: string, frames: number, ms = 15000) {
  return new Promise<{ codec: string; aus: AccessUnit[] }>((resolve, reject) => {
    const aus: AccessUnit[] = [];
    let codec = '';
    const h = startRtsp(url, opener, {
      onInfo: (i) => (codec = i.codec),
      onFrame: (au) => {
        aus.push(au);
        if (aus.length >= frames) {
          h.stop();
          resolve({ codec, aus });
        }
      },
      onError: (m) => {
        h.stop();
        reject(new Error(m));
      },
    });
    setTimeout(() => {
      h.stop();
      reject(new Error(`timeout after ${aus.length} frames`));
    }, ms);
  });
}

function expectError(url: string, ms = 12000) {
  return new Promise<string>((resolve, reject) => {
    const h = startRtsp(url, opener, {
      onInfo: () => {},
      onFrame: () => {
        h.stop();
        reject(new Error('got video'));
      },
      onError: (m) => resolve(m),
    });
    setTimeout(() => {
      h.stop();
      reject(new Error('no error'));
    }, ms);
  });
}

function probe(aus: AccessUnit[]) {
  const file = join(dir, `out-${Date.now()}.h264`);
  writeFileSync(file, Buffer.concat(aus.map((a) => Buffer.from(a.data))));
  const out = execFileSync('ffprobe', [
    '-v', 'error', '-count_frames', '-show_entries', 'stream=width,height,nb_read_frames', '-of', 'json', file,
  ]).toString();
  return JSON.parse(out).streams[0] as { width: number; height: number; nb_read_frames: string };
}

const tests: [string, () => Promise<void> | void][] = [];
const test = (n: string, f: () => Promise<void> | void) => tests.push([n, f]);

test('md5 matches node crypto', () => {
  for (const s of ['', 'abc', 'bblp:Streaming Server:a1b2c3d4', 'x'.repeat(200), 'Grüße']) {
    assert.equal(md5Hex(s), crypto.createHash('md5').update(s).digest('hex'));
  }
});

test('url + sdp parsing', () => {
  const u = parseRtspUrl('rtsps://bblp:a1b2c3d4@192.168.1.5:322/streaming/live/1');
  assert.deepEqual([u.tls, u.host, u.port, u.user, u.pass, u.bare], [
    true, '192.168.1.5', 322, 'bblp', 'a1b2c3d4', 'rtsps://192.168.1.5:322/streaming/live/1',
  ]);
  assert.equal(parseRtspUrl('rtsp://10.0.0.2/x').port, 554);
  const sdp = parseSdp(
    'v=0\r\nm=audio 0 RTP/AVP 97\r\na=control:trackA\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\n' +
      'a=fmtp:96 packetization-mode=1;sprop-parameter-sets=Z00AH5WoFAFuQA==,aO48gA==\r\na=control:stream=0\r\n',
  );
  assert.deepEqual([sdp.pt, sdp.encoding, sdp.control], [96, 'H264', 'stream=0']);
  assert.match(sdp.sprop, /^Z00/);
});

test('depacketizer drops frames after packet loss until the next keyframe', () => {
  const out: AccessUnit[] = [];
  const d = new H264Depacketizer((au) => out.push(au));
  const pkt = (seq: number, ts: number, marker: boolean, nal: number[]) =>
    Uint8Array.from([0x80, (marker ? 0x80 : 0) | 96, seq >> 8, seq & 255, ts >> 24, (ts >> 16) & 255, (ts >> 8) & 255, ts & 255, 0, 0, 0, 1, ...nal]);
  d.push(pkt(1, 1000, true, [0x41, 1, 2])); // P-frame before any keyframe → dropped
  d.push(pkt(2, 2000, false, [0x67, 9, 9, 9])); // SPS
  d.push(pkt(3, 2000, false, [0x68, 8])); // PPS
  d.push(pkt(4, 2000, true, [0x65, 7, 7])); // IDR
  d.push(pkt(5, 3000, true, [0x41, 3])); // P
  d.push(pkt(7, 4000, true, [0x41, 4])); // seq 6 lost → dropped
  d.push(pkt(8, 5000, true, [0x41, 5])); // still broken → dropped
  // FU-A keyframe split over 3 packets
  d.push(pkt(9, 6000, false, [0x7c, 0x85, 1, 2]));
  d.push(pkt(10, 6000, false, [0x7c, 0x05, 3]));
  d.push(pkt(11, 6000, true, [0x7c, 0x45, 4]));
  assert.equal(out.length, 3);
  assert.equal(out[0].key, true);
  assert.deepEqual(Array.from(out[0].data.subarray(0, 8)), [0, 0, 0, 1, 0x67, 9, 9, 9]);
  assert.equal(out[1].key, false);
  assert.equal(out[2].key, true);
  // FU-A reassembled NAL (after the SPS/PPS that keyframes get prepended)
  const tail = Array.from(out[2].data.subarray(out[2].data.length - 9));
  assert.deepEqual(tail, [0, 0, 0, 1, 0x65, 1, 2, 3, 4]);
});

test('Digest auth, SPS/PPS in-band: decodable 1280x720 video', async () => {
  const cam = await startCamera(18322, 'digest', 'inband');
  try {
    const { codec, aus } = await collect(`rtsps://${USER}:${CODE}@127.0.0.1:18322/streaming/live/1`, 45);
    assert.match(codec, /^avc1\.[0-9a-f]{6}$/);
    assert.equal(aus[0].key, true);
    const p = probe(aus);
    assert.equal(p.width, 1280);
    assert.equal(p.height, 720);
    assert.equal(Number(p.nb_read_frames), aus.length, 'every access unit decodes to a frame');
    writeFileSync(join(process.cwd(), 'test/.frames.json'), JSON.stringify({ codec, aus: aus.map((a) => ({ k: a.key, d: toBase64(a.data) })) }));
  } finally {
    cam.kill();
  }
});

test('Basic auth, SPS/PPS only in SDP: still decodable', async () => {
  const cam = await startCamera(18323, 'basic', 'sdp');
  try {
    const { aus } = await collect(`rtsps://${USER}:${CODE}@127.0.0.1:18323/streaming/live/1`, 30);
    assert.equal(aus[0].key, true);
    const p = probe(aus);
    assert.equal(p.width, 1280);
    assert.equal(Number(p.nb_read_frames), aus.length);
  } finally {
    cam.kill();
  }
});

test('wrong access code / wrong path / nothing listening', async () => {
  const cam = await startCamera(18324, 'digest', 'inband');
  try {
    assert.equal(await expectError(`rtsps://${USER}:wrongpass@127.0.0.1:18324/streaming/live/1`), 'The camera rejected the access code');
    assert.match(await expectError(`rtsps://${USER}:${CODE}@127.0.0.1:18324/nope`), /not found|refused/);
  } finally {
    cam.kill();
  }
  assert.match(await expectError(`rtsps://${USER}:${CODE}@127.0.0.1:18399/streaming/live/1`), /Can't reach/);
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
