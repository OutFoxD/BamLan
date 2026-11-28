#!/usr/bin/env node
/**
 * Collects the licenses of the open-source packages that end up in the app:
 * every package with code in the release JS bundle, plus every native module
 * that gets linked. Writes src/generated/licenses.json for the About screen.
 *
 *   npm run licenses
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const tmp = join(root, '.tmp-licenses');
rmSync(tmp, { recursive: true, force: true });

// 1. Packages in the release bundle (from its source map).
execFileSync('npx', ['expo', 'export', '--platform', 'android', '--source-maps', '--output-dir', tmp], {
  stdio: 'ignore',
  env: { ...process.env, EXPO_OFFLINE: '1', NODE_ENV: 'production' },
});
const jsDir = join(tmp, '_expo/static/js/android');
const mapFile = readdirSync(jsDir).find((f) => f.endsWith('.map'));
const map = JSON.parse(readFileSync(join(jsDir, mapFile), 'utf8'));
const names = new Set();
for (const src of map.sources) {
  const i = src.lastIndexOf('node_modules/');
  if (i < 0) continue;
  const parts = src.slice(i + 13).split('/');
  names.add(parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0]);
}
rmSync(tmp, { recursive: true, force: true });

// 2. Native modules that get linked into the APK.
const rn = JSON.parse(
  execFileSync('npx', ['expo-modules-autolinking', 'react-native-config', '--platform', 'android', '--json'], { encoding: 'utf8' }),
);
for (const [name, dep] of Object.entries(rn.dependencies ?? {})) if (dep?.platforms?.android) names.add(name);
const expoMods = JSON.parse(
  execFileSync('npx', ['expo-modules-autolinking', 'resolve', '--platform', 'android', '--json'], { encoding: 'utf8' }),
);
for (const m of expoMods.modules ?? []) names.add(m.packageName);
names.add('react-native'); // the runtime itself (incl. Hermes)

// 3. License info per package.
const LICENSE_FILES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license', 'LICENCE', 'license.md'];
const packages = [];
const texts = {};
for (const name of [...names].sort()) {
  const dir = join(root, 'node_modules', name);
  if (!existsSync(join(dir, 'package.json'))) continue;
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  let license = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type ?? 'UNKNOWN';
  const file = LICENSE_FILES.map((f) => join(dir, f)).find((f) => existsSync(f));
  const text = file ? readFileSync(file, 'utf8').trim() : '';
  const copyright = text.split('\n').find((l) => /copyright/i.test(l) && /\d{4}|\(c\)|©/i.test(l))?.trim() ?? '';
  if (!texts[license] && text) texts[license] = text;
  packages.push({ name, version: pkg.version, license, copyright });
}

// Fonts and icons are bundled assets with their own licenses.
const extra = [
  {
    name: 'Barlow and Barlow Condensed (fonts)',
    version: '',
    license: 'OFL-1.1',
    copyright: 'Copyright 2017 The Barlow Project Authors (https://github.com/jpt/barlow)',
  },
  {
    name: 'Material Design Icons (icon font)',
    version: '',
    license: 'Apache-2.0',
    copyright: 'Copyright Pictogrammers (https://pictogrammers.com)',
  },
];
packages.push(...extra);
const fontLicense = join(root, 'node_modules/@expo-google-fonts/barlow/LICENSE_FONT');
texts['OFL-1.1'] = existsSync(fontLicense)
  ? readFileSync(fontLicense, 'utf8').trim()
  : 'SIL Open Font License 1.1 — https://openfontlicense.org';
texts['Apache-2.0'] ??= 'Apache License 2.0 — https://www.apache.org/licenses/LICENSE-2.0';

mkdirSync(join(root, 'src/generated'), { recursive: true });
writeFileSync(join(root, 'src/generated/licenses.json'), JSON.stringify({ packages, texts }, null, 1) + '\n');
console.log(`${packages.length} entries, ${Object.keys(texts).length} license texts`);
