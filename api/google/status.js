// GET → whether Google sign-in is configured and, for a signed-in login, which Google connection it uses
// (its own browser connection, or the agency connection for client logins).
const L = require('../_lib');
const G = require('../_google');
module.exports = async (req, res) => {
  const configured = G.configured();
  const out = { configured, missing: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'DASHBOARD_PASSWORD'].filter((k) => !process.env[k]), connected: false };
  if (configured) await L.prime();
  const login = configured ? L.tenantOf(req) : null;
  if (login) {
    await G.loadShared();
    out.login = login.kind;
    const t = G.tokenFor(req);
    if (t && t.rt) Object.assign(out, { connected: true, source: t.source, email: t.source === 'agency' && login.kind !== 'main' ? 'Agency connection' : t.email, scopes: t.scopes || null, since: t.at_connected || null });
    out.agency = !!G.agencyToken();
    if (out.agency && t && t.source === 'agency') {
      const h = await G.sharedHealth();
      if (h.expired) Object.assign(out, { connected: false, expired: true, error: h.error, reconnect: login.kind === 'main' ? '/api/google/login' : null });
      else out.verified = !!h.verified;
    }
  }
  return L.send(res, 200, out);
};
