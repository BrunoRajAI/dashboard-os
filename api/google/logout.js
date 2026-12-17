// POST → removes the Google token from this browser and revokes it (best effort). Dashboard sign-in is kept.
// The token is not revoked when it belongs to the same Google account as the agency connection, because revoking
// would also cut off GA4 / Search Console for every client login.
const L = require('../_lib');
const G = require('../_google');
module.exports = async (req, res) => {
  if (req.method !== 'POST') return L.send(res, 405, { error: 'Use POST' });
  await L.prime();
  if (!L.tenantOf(req)) return L.send(res, 401, { error: 'Sign in required' });
  await G.loadShared();
  const t = G.getToken(req);
  const a = G.agencyToken();
  const shared = !!(t && a && t.email && t.email === a.email);
  if (t && t.rt && !shared) { try { await G.postForm(G.URLS.revoke, { token: t.rt }); } catch (e) { /* ignore */ } }
  return L.send(res, 200, { ok: true, revoked: !!(t && t.rt && !shared) }, { 'Set-Cookie': G.clearTokenCookie() });
};
