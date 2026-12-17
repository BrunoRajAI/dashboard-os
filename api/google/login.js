// GET → redirects to Google's consent screen (read-only GA4 + Search Console).
const crypto = require('crypto');
const L = require('../_lib');
const G = require('../_google');
module.exports = async (req, res) => {
  const go = (loc, cookie) => { res.statusCode = 302; res.setHeader('Location', loc); res.setHeader('Cache-Control', 'no-store'); if (cookie) res.setHeader('Set-Cookie', cookie); res.end(); };
  if (!G.configured()) return go('/?google_error=not_configured');
  // Google only accepts the registered redirect URI, so always start on the canonical host.
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  const canon = new URL(G.appUrl());
  if (host && host !== canon.host && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return go(G.appUrl() + '/api/google/login' + (/[?&]replace=1\b/.test(req.url || '') ? '?replace=1' : ''));
  // ?replace=1 (master only, checked in the callback): this sign-in may replace the agency connection with another Google account
  const replace = new URL(req.url, 'http://x').searchParams.get('replace') === '1';
  const state = crypto.randomBytes(24).toString('base64url') + (replace ? '.r' : '');
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: G.redirectUri(), response_type: 'code',
    scope: G.SCOPES.join(' '), access_type: 'offline', prompt: 'consent select_account', include_granted_scopes: 'true', state,
  });
  // Domain hint only for signing in from the sign-in screen; a signed-in master may connect any Google account.
  await L.prime();
  const d = G.allowedDomains();
  if (!L.tenantOf(req) && d.length === 1 && !process.env.GOOGLE_ALLOWED_EMAILS) q.set('hd', d[0]);
  return go(G.URLS.auth + '?' + q.toString(), G.stateCookie(state));
};
