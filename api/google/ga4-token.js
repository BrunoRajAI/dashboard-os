// GET → short-lived Google access token from the agency connection, for PPC Tracker's Paid · GA4 tab (server to server).
// Only callers with header x-link-secret equal to PPC_LINK_SECRET get one. The refresh token never leaves this server,
// and the token carries the agency connection's read-only scopes (GA4 + Search Console readonly).
const crypto = require('crypto');
const L = require('../_lib');
const G = require('../_google');

const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const secret = process.env.PPC_LINK_SECRET;
  if (!secret || secret.length < 32) return L.send(res, 503, { error: 'link_not_configured' });
  if (!same(req.headers['x-link-secret'] || '', secret)) return L.send(res, 401, { error: 'unauthorized' });
  if (!G.configured()) return L.send(res, 503, { error: 'google_not_configured' });
  await L.prime();
  await G.loadShared();
  const t = G.agencyToken();
  if (!t || !t.rt) return L.send(res, 409, { error: 'no_agency_connection' });
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, refresh_token: t.rt, grant_type: 'refresh_token' }),
  }).catch(() => null);
  const d = r ? await r.json().catch(() => ({})) : {};
  if (!r || !r.ok || !d.access_token) return L.send(res, 502, { error: 'google_refresh_failed', detail: d.error || (r && r.status) || 'network' });
  return L.send(res, 200, { access_token: d.access_token, expires_in: d.expires_in || 3600 });
};
