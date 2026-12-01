/**
 * - Adds a web base path when exporting the web demo (see scripts/web-demo.mjs).
 * - Puts the git commit into `extra.commit`, shown next to the version in the app.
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

module.exports = ({ config }) => {
  const out = { ...config, extra: { ...config.extra, commit: commit() } };
  const base = process.env.BAMLAN_WEB_BASE;
  if (base) out.experiments = { ...config.experiments, baseUrl: base };
  // Builds published on GitHub update themselves (src/store/appUpdate.ts). Set by eas.json's
  // preview profile. Play Store builds must not: Play forbids apps that update themselves,
  // so they get neither the flag nor the install permissions.
  if (process.env.BAMLAN_SELF_UPDATE === '1') {
    out.extra.selfUpdate = true;
    out.android = {
      ...config.android,
      permissions: [...(config.android?.permissions ?? []), 'android.permission.REQUEST_INSTALL_PACKAGES'],
    };
  }
  return out;
};
