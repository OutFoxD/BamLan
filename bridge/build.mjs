#!/usr/bin/env node
/**
 * Builds the BamLan helper for release (used by .github/workflows/android-apk.yml):
 *   node bridge/build.mjs <web-folder> <out-folder> <version> [node binaries...]
 * - <out>/bamlan-bridge.cjs: the script with its version, for anyone with Node 20+
 * - <out>/web.zip: the app's files (the browser version, built for /bamlan)
 * - for each node binary given as <file>=<name>: a single executable <out>/<name> with the
 *   script and web.zip inside (Node SEA). The binaries must be the same Node version as the
 *   one running this script (the blob format is per version).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [web, out, version, ...bins] = process.argv.slice(2);
if (!web || !out || !version) {
  console.error('usage: node bridge/build.mjs <web-folder> <out-folder> <version> [node-binary=name ...]');
  process.exit(1);
}
const here = path.dirname(fileURLToPath(import.meta.url));
fs.mkdirSync(out, { recursive: true });
const script = fs.readFileSync(path.join(here, 'bamlan-bridge.cjs'), 'utf8').replace("const VERSION = '0.0.0-dev';", `const VERSION = '${version}';`);
if (!script.includes(`'${version}'`)) throw new Error('version placeholder not found');
fs.writeFileSync(path.join(out, 'bamlan-bridge.cjs'), script);
const zip = path.resolve(out, 'web.zip');
fs.rmSync(zip, { force: true });
execFileSync('zip', ['-qr', '-X', zip, '.'], { cwd: web });
console.log(`script and web.zip (${Math.round(fs.statSync(zip).size / 1024)} KB) in ${out}`);

if (bins.length) {
  const work = fs.mkdtempSync(path.join(out, '.sea-'));
  const cfg = path.join(work, 'sea-config.json');
  const blob = path.join(work, 'sea.blob');
  fs.writeFileSync(
    cfg,
    JSON.stringify({
      main: path.join(out, 'bamlan-bridge.cjs'),
      output: blob,
      disableExperimentalSEAWarning: true,
      useCodeCache: false,
      useSnapshot: false,
      assets: { 'web.zip': zip },
    }),
  );
  execFileSync(process.execPath, ['--experimental-sea-config', cfg], { stdio: 'inherit' });
  for (const spec of bins) {
    const [src, name] = spec.split('=');
    const dest = path.join(out, name);
    fs.copyFileSync(src, dest);
    fs.chmodSync(dest, 0o755);
    execFileSync('npx', ['--yes', 'postject@1.0.0-alpha.6', dest, 'NODE_SEA_BLOB', blob, '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'], {
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    console.log(`${name}: ${Math.round(fs.statSync(dest).size / 1024 / 1024)} MB`);
  }
  fs.rmSync(work, { recursive: true, force: true });
}
