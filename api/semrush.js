// Semrush has been removed from every dashboard (2026-11-11). SEO data now comes from DataForSEO (/api/dataforseo,
// "SEO data" menu). This endpoint stays only so older pages get a clear answer instead of a 404.
const L = require('./_lib');
module.exports = require('./_audit').wrap(async (req, res) => {
  if (!process.env.DASHBOARD_PASSWORD) return L.notConfigured(res);
  return L.send(res, 410, { error: 'Semrush has been removed. SEO data now comes from DataForSEO: open the "SEO data" menu.', code: 'semrush_removed' });
});
