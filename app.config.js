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
  return out;
};
