/**
 * - Adds a web base path when exporting the web demo (see scripts/web-demo.mjs).
 * - Puts the git commit into `extra.commit`, shown next to the version in the app.
 * - Lets file managers open STL, 3MF and G-code files with BamLan, and other apps share
 *   them to it (taken by src/components/IncomingFiles.tsx).
 */
const { execSync } = require('node:child_process');

function commit() {
  if (process.env.EAS_BUILD_GIT_COMMIT_HASH) return process.env.EAS_BUILD_GIT_COMMIT_HASH.slice(0, 7);
  try {
    return execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return undefined;
  }
}

// File managers and apps name model files differently; Android itself calls .stl
// application/vnd.ms-pki.stl, and many apps send unknown types as application/octet-stream.
const MODEL_TYPES = [
  'model/stl',
  'model/x.stl-binary',
  'model/x.stl-ascii',
  'application/sla',
  'application/vnd.ms-pki.stl',
  'model/3mf',
  'application/vnd.ms-package.3dmanufacturing-3dmodel+xml',
  'text/x.gcode',
  'text/x-gcode',
  'application/octet-stream',
];

module.exports = ({ config }) => {
  const out = { ...config, extra: { ...config.extra, commit: commit() } };
  out.android = {
    ...config.android,
    intentFilters: [
      ...(config.android?.intentFilters ?? []),
      {
        action: 'VIEW',
        category: ['DEFAULT'],
        data: [{ scheme: 'content' }, { scheme: 'file' }, ...MODEL_TYPES.map((mimeType) => ({ mimeType }))],
      },
      { action: 'SEND', category: ['DEFAULT'], data: MODEL_TYPES.map((mimeType) => ({ mimeType })) },
    ],
  };
  const base = process.env.BAMLAN_WEB_BASE;
  if (base) out.experiments = { ...config.experiments, baseUrl: base };
  // Builds published on GitHub update themselves (src/store/appUpdate.ts). Set by eas.json's
  // preview profile. Play Store builds must not: Play forbids apps that update themselves,
  // so they get neither the flag nor the install permissions.
  if (process.env.BAMLAN_SELF_UPDATE === '1') {
    out.extra.selfUpdate = true;
    out.android.permissions = [...(config.android?.permissions ?? []), 'android.permission.REQUEST_INSTALL_PACKAGES'];
  }
  return out;
};
