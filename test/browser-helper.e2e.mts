// Run: node scripts/web-demo.mjs /tmp/webout /bamlan && npx tsx test/browser-helper.e2e.mts (port 8883 and 7373 free).
// Screenshots go to /tmp/e2e.
// Browser version end to end: the helper serves the web build, Chromium adds a printer
// (fake MQTT printer on 127.0.0.1:8883) and sees its live status through the helper.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import tls from 'node:tls';
import { Aedes } from 'aedes';
import { demoReport, demoVersion } from '../src/lib/bambu/demoData';
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';

fs.mkdirSync('/tmp/e2e', { recursive: true });
const require = createRequire(import.meta.url);
const bridge = require('../bridge/bamlan-bridge.cjs');
const SERIAL = '00M00A123456789', CODE = 'a1b2c3d4';
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=' + SERIAL, '-keyout', '/tmp/e2e/key.pem', '-out', '/tmp/e2e/cert.pem'], { stdio: 'ignore' });
const broker = await Aedes.createBroker();
const requests: any[] = [];
broker.authenticate = (_c, u, p, cb) => cb(null, u === 'bblp' && p?.toString() === CODE);
const publish = (o: unknown) => broker.publish({ cmd: 'publish', topic: `device/${SERIAL}/report`, payload: Buffer.from(JSON.stringify(o)), qos: 0, retain: false, dup: false }, () => {});
broker.on('publish', (pk, client) => {
  if (!client || pk.topic !== `device/${SERIAL}/request`) return;
  const m = JSON.parse(pk.payload.toString());
  requests.push(m);
  if (m.pushing?.command === 'pushall') setTimeout(() => publish(demoReport()), 10);
  if (m.info?.command === 'get_version') setTimeout(() => publish(demoVersion()), 10);
});
const mqtt = tls.createServer({ key: fs.readFileSync('/tmp/e2e/key.pem'), cert: fs.readFileSync('/tmp/e2e/cert.pem') }, (s) => broker.handle(s));
await new Promise<void>((r) => mqtt.listen(8883, '127.0.0.1', () => r()));
// The fake printer runs on this computer, which the helper only reaches when allowed to.
const helper = await bridge.start({ port: 7373, host: '127.0.0.1', web: '/tmp/webout', quiet: true, allowLoopback: true });

const b = await chromium.launch({ args: ['--no-sandbox'] });
const page = await b.newPage({ viewport: { width: 1280, height: 860 } });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
try {
  await page.goto('http://127.0.0.1:7373/');
  await page.getByText('Connected to the helper').waitFor({ timeout: 15000 });
  await page.screenshot({ path: '/tmp/e2e/1-start.png' });
  await page.getByText('Add printer by hand').click();
  await page.getByPlaceholder('192.168.1.50').fill('127.0.0.1');
  await page.getByPlaceholder('00M00A000000000').fill(SERIAL);
  await page.getByPlaceholder('12345678').fill(CODE);
  await page.getByText('Connect and add').click();
  await page.locator('text=Cable clip v3 (x12) >> visible=true').first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: '/tmp/e2e/2-printer.png' });
  console.log('printer screen shows the job; requests seen by the printer:', requests.map((r) => Object.keys(r)[0] + ':' + (Object.values(r)[0] as any).command).join(', '));
  await page.goto('http://127.0.0.1:7373/bamlan/settings');
  await page.getByText('Connected to the helper').waitFor({ timeout: 15000 });
  await page.screenshot({ path: '/tmp/e2e/3-settings.png' });
  console.log('page errors:', errors.length ? errors : 'none');
} catch (e) {
  await page.screenshot({ path: '/tmp/e2e/error.png' });
  console.error('FAILED', (e as Error).message, errors);
  process.exitCode = 1;
} finally {
  await b.close();
  helper.close();
  mqtt.close();
  broker.close(() => {});
}
