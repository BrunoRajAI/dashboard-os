// Public health check (added 2026-10-28): GET /api/health → is each AI provider set up and answering?
// Booleans only; no keys, no account details, no data. Cached 5 minutes per instance.
//   ai.primary            'openrouter' when an OpenRouter key is set (master dashboard or OPENROUTER_API_KEY), else
//                         'anthropic-direct' when only ANTHROPIC_API_KEY is set
//   ai.openrouter         key set / accepted by OpenRouter / credits left (GET openrouter.ai/api/v1/key, no tokens used)
//   ai.anthropicFallback  ANTHROPIC_API_KEY set / accepted (GET /v1/models, no tokens used); used when OpenRouter fails
const L = require('./_lib');
const { orKey } = require('./_orkey');
const E = process.env;
const OR = (E.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
async function fetchT(url, opts, ms) { const c = new AbortController(); const t = setTimeout(() => c.abort(), ms || 8000); try { return await fetch(url, Object.assign({}, opts, { signal: c.signal })); } finally { clearTimeout(t); } }
let HC = null;
async function ai() {
  const k = await orKey();
  const v = { primary: k ? 'openrouter' : E.ANTHROPIC_API_KEY ? 'anthropic-direct' : 'none', openrouter: { keySet: !!k, valid: null, creditsLeft: null }, anthropicFallback: { keySet: !!E.ANTHROPIC_API_KEY, valid: null } };
  if (k) { try { const r = await fetchT(OR + '/key', { headers: { authorization: 'Bearer ' + k } }); v.openrouter.valid = r.ok; if (r.ok) { const j = (await r.json().catch(() => ({}))).data || {}; v.openrouter.creditsLeft = j.limit_remaining == null ? (j.limit == null ? 'no limit set' : null) : j.limit_remaining > 0; } } catch (e) { v.openrouter.valid = false; } }
  if (E.ANTHROPIC_API_KEY) { try { const r = await fetchT((E.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, '') + '/v1/models?limit=1', { headers: { 'x-api-key': E.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' } }); v.anthropicFallback.valid = r.ok; } catch (e) { v.anthropicFallback.valid = false; } }
  return v;
}
module.exports = async (req, res) => {
  if (req.method !== 'GET') return L.send(res, 405, { error: 'Use GET' });
  if (HC && Date.now() - HC.at < 300000) return L.send(res, 200, HC.v);
  const v = { ai: await ai(), checkedAt: new Date().toISOString() };
  HC = { at: Date.now(), v }; return L.send(res, 200, v);
};
