// OpenRouter key for add-ons that call OpenRouter outside the AI gateway (ai-monitor.js, health.js). Same source and
// encryption as _router.js: OPENROUTER_API_KEY, else the key the master saved (Blob ai/openrouter-key.json, AES-256-GCM).
const crypto = require('crypto');
const E = process.env;
const ck = () => crypto.createHash('sha256').update('dashos-ai-v1:' + (E.TOKEN_ENCRYPTION_KEY || E.DASHBOARD_PASSWORD || '') + ':' + (E.GOOGLE_CLIENT_SECRET || '')).digest();
function dec(s) { try { const b = Buffer.from(String(s), 'base64url'); const d = crypto.createDecipheriv('aes-256-gcm', ck(), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); } catch (e) { return null; } }
let C = { at: 0, k: null };
async function orKey() {
  if (E.OPENROUTER_API_KEY) return E.OPENROUTER_API_KEY;
  if (C.at && Date.now() - C.at < 60000) return C.k;
  let k = null;
  if (E.BLOB_READ_WRITE_TOKEN) {
    try { const b = require('@vercel/blob'); const r = await b.get('ai/openrouter-key.json', { access: 'private', useCache: false }); if (r && r.statusCode === 200 && r.stream) { const o = JSON.parse(await new Response(r.stream).text()); k = o && o.k ? dec(o.k) : null; } } catch (e) { k = null; }
  }
  C = { at: Date.now(), k }; return k;
}
module.exports = { orKey };
