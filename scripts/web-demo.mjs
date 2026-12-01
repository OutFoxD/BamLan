/**
 * Builds the web demo (demo printer only: browsers can't open raw sockets) for
 * a sub-path such as protofox.at/bamlan, which is served by GitHub Pages + Jekyll.
 *
 *   node scripts/web-demo.mjs ../project-portfolio/bamlan [/bamlan]
 *
 * Jekyll drops files and folders that start with "_", so Expo's `_expo` folder
 * becomes `expo`, chunks like `_layout-<hash>.js` get an "x" in front, and the
 * references to them are rewritten.
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const target = process.argv[2];
const base = (process.argv[3] ?? '/bamlan').replace(/\/+$/, '');
if (!target) {
  console.error('usage: node scripts/web-demo.mjs <target-dir> [base-path]');
  process.exit(1);
}

const out = 'dist-web';
fs.rmSync(out, { recursive: true, force: true });
execSync(`npx expo export --platform web --output-dir ${out} --clear`, {
  stdio: 'inherit',
  env: { ...process.env, BAMLAN_WEB_BASE: base },
});

fs.renameSync(path.join(out, '_expo'), path.join(out, 'expo'));
const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
let rewritten = 0;
for (const file of walk(out)) {
  if (!/\.(html|js|css|json|map)$/.test(file)) continue;
  const src = fs.readFileSync(file, 'utf8');
  const next = src.split(`${base}/_expo/`).join(`${base}/expo/`);
  if (next !== src) {
    fs.writeFileSync(file, next);
    rewritten++;
  }
}
// Route chunks like `_layout-<hash>.js` and `__common-<hash>.js` start with "_" too.
const renames = walk(out)
  .filter((f) => /^[_.]/.test(path.basename(f)))
  .map((f) => [f, path.join(path.dirname(f), 'x' + path.basename(f))]);
for (const [from, to] of renames) fs.renameSync(from, to);
if (renames.length) {
  for (const file of walk(out)) {
    if (!/\.(html|js|css|json|map)$/.test(file)) continue;
    let src = fs.readFileSync(file, 'utf8');
    const before = src;
    for (const [from, to] of renames) src = src.split('/' + path.basename(from)).join('/' + path.basename(to));
    if (src !== before) {
      fs.writeFileSync(file, src);
      rewritten++;
    }
  }
}

// Anything else Jekyll would skip?
const hidden = walk(out).filter((f) => path.relative(out, f).split(path.sep).some((part) => /^[_.#]/.test(part)));
if (hidden.length) {
  console.error('Jekyll would skip these files:\n' + hidden.join('\n'));
  process.exit(1);
}

// A static host only knows index.html. Give the routes people reload on their own copy.
for (const route of ['about', 'edit', 'settings', 'printer/demo', 'firmware', 'files', 'debug', 'models', 'printables', 'slice']) {
  fs.mkdirSync(path.join(out, route), { recursive: true });
  fs.copyFileSync(path.join(out, 'index.html'), path.join(out, route, 'index.html'));
}

fs.rmSync(target, { recursive: true, force: true });
fs.cpSync(out, target, { recursive: true });
console.log(`\nWeb demo for ${base} written to ${target} (${rewritten} files rewritten).`);
