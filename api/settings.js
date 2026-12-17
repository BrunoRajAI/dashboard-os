// GET → property settings (brand rules, competitors, seed topic) for the signed-in login only.
// Every website of the login is listed, even without a saved settings row, so the property list is the same in
// every browser. Rows without saved settings use the id "g:<domain>" (the id the Google-based list already uses).
// POST ?llm=tasks {data} → Claude reading for the Opportunities & Actions agent (see _llm.js).
// AI gateway (see _router.js, added 2026-10-27):
//   GET  ?ai=status            → role, provider, this dashboard's budget and spend; the master also gets key status,
//                                routing tiers with prices and the routing policy
//   GET  ?ai=usage             → this month's usage (master: every dashboard, per model and task, recent routing decisions)
//   GET  ?ai=catalog           → master only: tool-capable OpenRouter models with prices, for the tier pickers
//   POST ?ai=key {key} / ?ai=delkey / ?ai=config {...} → master only: OpenRouter key and routing / budget settings
const L = require('./_lib');
const settings = require('./_settings.json');
const body = (req) => { let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = null; } } return b; };
module.exports = async (req, res) => {
  if (!process.env.DASHBOARD_PASSWORD) return L.notConfigured(res);
  await L.prime();
  const login = L.tenantOf(req);
  if (!login) return L.send(res, 401, { error: 'Sign in required' });
  const q = req.query || {};
  if (q.ai) {
    const R = require('./_router');
    const admin = login.kind === 'main';
    try {
      if (req.method === 'GET') {
        if (q.ai === 'status') return L.send(res, 200, await R.status(login));
        if (q.ai === 'usage') return L.send(res, 200, await R.usageReport(login));
        if (q.ai === 'catalog') { if (!admin) return L.send(res, 403, { error: 'Only the master dashboard can do this.' }); return L.send(res, 200, { models: await R.catalogForAdmin() }); }
        return L.send(res, 400, { error: 'Unknown request' });
      }
      if (req.method !== 'POST') return L.send(res, 405, { error: 'Use GET or POST' });
      if (!admin) return L.send(res, 403, { error: 'Only the master dashboard can change AI settings.' });
      const b = body(req) || {};
      if (q.ai === 'key') { await R.setKey(b.key); return L.send(res, 200, { ok: true, message: 'OpenRouter key saved. Every dashboard now routes through OpenRouter.' }); }
      if (q.ai === 'delkey') { await R.delKey(); return L.send(res, 200, { ok: true, message: 'OpenRouter key removed. Dashboards fall back to the direct Claude API.' }); }
      if (q.ai === 'config') { const c = await R.setCfg(b); return L.send(res, 200, { ok: true, config: c }); }
      return L.send(res, 400, { error: 'Unknown request' });
    } catch (e) { return L.send(res, e.status || 500, { error: e.message || 'AI settings request failed.', code: e.code }); }
  }
  if (req.method === 'POST') {
    const b = body(req);
    const mode = String(q.llm || '');
    if (!b || !b.domain || !L.domainAllowed(login, b.domain)) return L.send(res, 403, { error: 'This login does not have access to that property.' });
    return require('./_llm').handle(req, res, mode, b);
  }
  const rows = settings.filter((r) => L.domainAllowed(login, r.domain));
  login.domains.forEach((d) => {
    if (rows.some((r) => L.rootOf(r.domain) === d)) return;
    const name = login.names[d] || d.charAt(0).toUpperCase() + d.slice(1);
    rows.push({ property_id: 'g:' + d, name, domain: d, canonical: 'https://' + d + '/', brand: name, aliases: [d.split('.')[0], d, name.toLowerCase()].filter((v, i, a) => a.indexOf(v) === i).join('|'), project_id: null, campaign_id: '', database: 'us', device: 'desktop', language: 'en', timezone: '', competitors: '', seed: '', logo: '', ga4_property: '', gsc_property: '' });
  });
  return L.send(res, 200, rows);
};
