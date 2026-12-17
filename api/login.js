// POST {password} → sets an HttpOnly session cookie for the login that password opens:
// DASHBOARD_PASSWORD = master dashboard, PARTNER_GROUP_PASSWORD = Partner Group, client logins from the master
// dashboard or CLIENT_PW_<DOMAIN_KEY> = that client's login (see _lib.js).
// Every attempt is recorded in the API tracker (_audit.js) with time, IP and location; failed ones are master-only.
const L = require('./_lib');
module.exports = async (req, res) => {
  // /api/logout is rewritten here (vercel.json) to stay within the Hobby plan's function limit
  if ((req.query && req.query.logout) || /[?&]logout=1/.test(req.url || '')) return L.send(res, 200, { ok: true }, { 'Set-Cookie': L.clearCookie() });
  if (!process.env.DASHBOARD_PASSWORD || !process.env.SEMRUSH_API_KEY) return L.notConfigured(res);
  if (req.method !== 'POST') return L.send(res, 405, { error: 'Use POST' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const pw = body && typeof body.password === 'string' ? body.password.slice(0, 200) : '';
  await new Promise((r) => setTimeout(r, 400)); // slow down guessing
  const id = await L.loginFor(pw);
  const A = require('./_audit');
  if (!id) { A.signIn(req, null, false); await A.flush(); return L.send(res, 401, { error: 'Incorrect password' }); }
  const t = L.tenantById(id);
  A.signIn(req, t, true); await A.flush(); // sign-ins are rare: write them straight away
  return L.send(res, 200, { ok: true, login: { kind: t.kind, name: t.name } }, { 'Set-Cookie': L.newSessionCookie(id) });
};
