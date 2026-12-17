// GET ?code&state from Google → exchanges the code server-side, stores the encrypted token cookie,
// and signs the browser in to the dashboard (main login) when the Google account is on the allow-list.
// Only the master dashboard connects Google (since 2026-10-27): its connection becomes the agency connection that every
// dashboard (Partner Group and client logins) uses automatically; those logins cannot connect or replace it.
const L = require('../_lib');
const G = require('../_google');
module.exports = async (req, res) => {
  const q = new URL(req.url, 'http://x').searchParams;
  const done = (path, cookies) => { res.statusCode = 302; res.setHeader('Location', path); res.setHeader('Cache-Control', 'no-store'); res.setHeader('Set-Cookie', [G.clearStateCookie()].concat(cookies || [])); res.end(); };
  const fail = (code) => { console.warn('[google-callback] failed: ' + code); return done('/?google_error=' + encodeURIComponent(code)); };
  if (!G.configured()) return fail('not_configured');
  if (q.get('error')) return fail(q.get('error') === 'access_denied' ? 'access_denied' : 'google_' + q.get('error'));
  const st = G.readCookie(req, G.SCOOKIE);
  if (!st || !q.get('state') || !L.safeEqual(st, q.get('state'))) return fail('state_mismatch');
  await L.prime();
  const login = L.tenantOf(req);
  const r = await G.postForm(G.URLS.token, { code: q.get('code') || '', client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: G.redirectUri(), grant_type: 'authorization_code' });
  if (!r.ok || !r.j.access_token) return fail('token_exchange_failed');
  const claims = G.decodeIdToken(r.j.id_token);
  const email = String(claims.email || '').toLowerCase();
  if (!email || claims.email_verified === false) return fail('email_unverified');
  // A client-group or client login may connect Google only with an allowed (agency) account; the browser then becomes
  // the master dashboard, exactly as signing in with that account from the sign-in screen would.
  const upgrade = !!(login && login.kind !== 'main');
  if (upgrade && !G.emailAllowed(email)) return fail(login.kind === 'client' ? 'client_login' : 'account_not_allowed');
  const already = !!login;
  if (!already && !G.emailAllowed(email)) return fail('account_not_allowed');
  const granted = String(r.j.scope || '');
  const scopes = { ga4: granted.includes('analytics.readonly'), gsc: granted.includes('webmasters.readonly') };
  const old = G.getToken(req);
  const rt = r.j.refresh_token || (old && old.email === email ? old.rt : null);
  if (!rt) return fail('no_refresh_token');
  const tok = { rt, at: r.j.access_token, exp: Math.floor(Date.now() / 1000) + (r.j.expires_in || 3600), email, scopes, at_connected: new Date().toISOString() };
  // Agency connection rules:
  // - a signed-in master dashboard (Connect Google / Use another Google account) sets the agency connection to this account;
  // - signing in from the sign-in screen with another Google account keeps a working agency connection, so every
  //   browser keeps reading data through it; it is replaced when there is none, it has expired, or ?replace=1 was used.
  await G.loadShared(true);
  const agency = G.agencyToken();
  const replace = String(q.get('state')).endsWith('.r');
  let keep = !already && !replace && !!(agency && agency.email && agency.email !== email);
  if (keep) { const h = await G.sharedHealth().catch(() => ({})); if (h.expired) keep = false; }
  if (!keep) {
    let saved = false; try { saved = await G.saveShared(tok); } catch (e) { console.warn('[google-callback] could not save the agency connection: ' + e.message); }
    if (!saved) console.warn('[google-callback] agency connection not saved (Blob storage unavailable); only this browser is connected');
  }
  const cookies = [G.tokenCookie(tok)];
  if (!already || upgrade) cookies.push(L.newSessionCookie('main'));
  return done('/?google=connected' + (keep ? '&agency=kept' : ''), cookies);
};
