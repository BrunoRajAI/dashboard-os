// GET → GA4 properties and Search Console sites the Google connection can read, limited to the signed-in login's domains.
const G = require('../_google');
module.exports = require('../_audit').wrap(G.withGoogle(async (req, at, tok, login) => {
  const out = G.filterProps(login, await G.listProps(at));
  return { email: tok.source === 'agency' && login.kind !== 'main' ? 'Agency connection' : tok.email, source: tok.source || 'browser', ga4: out.ga4, gsc: out.gsc, errors: out.errors };
})); // wrap: the API tracker attributes the GA4 / GSC calls to this request
