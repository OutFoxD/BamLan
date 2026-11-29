#!/usr/bin/env node
/**
 * Raises the app version in app.json by one patch step (1.1.0 -> 1.1.1). Run before every
 * build, so the installed app's version (Android app info, Settings, About, Debug log) says
 * which build it is. The build number is counted up by EAS on its own.
 *
 *   npm run bump
 */
import { readFileSync, writeFileSync } from 'node:fs';

const raw = readFileSync('app.json', 'utf8');
const app = JSON.parse(raw);
const [major, minor, patch] = app.expo.version.split('.').map(Number);
const next = `${major}.${minor}.${patch + 1}`;
writeFileSync('app.json', raw.replace(`"version": "${app.expo.version}"`, `"version": "${next}"`));
console.log(next);
