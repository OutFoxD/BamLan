/**
 * Adds a web base path when exporting the web demo (see scripts/web-demo.mjs).
 * Native builds don't set BAMLAN_WEB_BASE, so they use app.json as is.
 */
module.exports = ({ config }) => {
  const base = process.env.BAMLAN_WEB_BASE;
  if (!base) return config;
  return { ...config, experiments: { ...config.experiments, baseUrl: base } };
};
