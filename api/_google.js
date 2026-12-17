// Google sign-in (OAuth 2.0, read-only GA4 + Search Console scopes) and API helpers.
// The refresh token is kept only in an AES-256-GCM encrypted, HttpOnly cookie in the signed-in browser;
// GOOGLE_CLIENT_SECRET never leaves the server.
// Multi-client (added 2026-10-26):
//   - Shared Google connection: when the master dashboard connects Google, the encrypted connection is saved
//     server-side (Vercel Blob, private store, BLOB_READ_WRITE_TOKEN) and every login (master, Partner Group and
//     clients) reads GA4 / Search Console through that one Google account, with nothing to connect. Only the master
//     can connect or replace it (since 2026-10-27). GOOGLE_AGENCY_TOKEN (optional env var) overrides it.
//   - Every request is limited to the signed-in login's domains: a Search Console site or GA4 property
//     (matched by its web data stream URL) outside them is refused, and property lists are filtered.
//   - Semrush (kind "semcmp") runs with the Semrush key of that property (Partner Group → SEMRUSH_API_KEY, others →
//     the key saved in the master dashboard); without a key it is refused. The master dashboard itself never runs
//     Semrush (since 2026-10-27).
const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');
const L = require('./_lib');

// The Semrush REST calls in _gx.js put SEMRUSH_API_KEY in the URL; inside a semcmp request this swaps it for the key
// of the property being compared (AsyncLocalStorage keeps concurrent requests apart).
const semALS = new AsyncLocalStorage();
let fetchPatched = false;
function patchFetch() {
  if (fetchPatched) return; fetchPatched = true;
  const orig = global.fetch;
  global.fetch = function (url, opts) {
    const k = semALS.getStore();
    if (k && typeof url === 'string' && url.startsWith('https://api.semrush.com/')) {
      const envKey = 'key=' + encodeURIComponent(process.env.SEMRUSH_API_KEY || '');
      url = url.includes(envKey) && process.env.SEMRUSH_API_KEY ? url.replace(envKey, 'key=' + encodeURIComponent(k)) : url.replace(/([?&])key=[^&]*/, '$1key=' + encodeURIComponent(k));
    }
    return orig.call(this, url, opts);
  };
}

const E = process.env;
const URLS = {
  auth: E.G_OAUTH_AUTH || 'https://accounts.google.com/o/oauth2/v2/auth',
  token: E.G_OAUTH_TOKEN || 'https://oauth2.googleapis.com/token',
  revoke: E.G_OAUTH_REVOKE || 'https://oauth2.googleapis.com/revoke',
  admin: E.G_GA_ADMIN || 'https://analyticsadmin.googleapis.com/v1beta',
  data: E.G_GA_DATA || 'https://analyticsdata.googleapis.com/v1beta',
  gsc: E.G_GSC || 'https://www.googleapis.com/webmasters/v3',
};
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/analytics.readonly', 'https://www.googleapis.com/auth/webmasters.readonly'];
const GCOOKIE = 'seoos_g';
const SCOOKIE = 'seoos_gstate';
const G_MAX_AGE = 30 * 24 * 3600;

const configured = () => !!(E.GOOGLE_CLIENT_ID && E.GOOGLE_CLIENT_SECRET && E.DASHBOARD_PASSWORD);
const appUrl = () => (E.APP_URL || 'https://seo-os-smoky.vercel.app').replace(/\/+$/, '');
const redirectUri = () => appUrl() + '/api/google/callback';
const allowedDomains = () => String(E.GOOGLE_ALLOWED_DOMAINS == null ? 'example.com' : E.GOOGLE_ALLOWED_DOMAINS).split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
const allowedEmails = () => String(E.GOOGLE_ALLOWED_EMAILS || '').split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
function emailAllowed(email) {
  const e = String(email || '').toLowerCase();
  if (!e.includes('@')) return false;
  if (allowedEmails().includes(e)) return true;
  return allowedDomains().includes(e.split('@')[1]);
}

const key = () => crypto.createHash('sha256').update('seo-os-google-v1:' + E.GOOGLE_CLIENT_SECRET + ':' + (E.TOKEN_ENCRYPTION_KEY || E.DASHBOARD_PASSWORD || '')).digest();
function seal(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64url');
}
function unseal(s) {
  try {
    const b = Buffer.from(String(s), 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
  } catch (e) { return null; }
}
const readCookie = (req, name) => {
  const raw = String(req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(name + '='));
  return raw ? decodeURIComponent(raw.slice(name.length + 1)) : null;
};
const tokenCookie = (tok) => `${GCOOKIE}=${seal(tok)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${G_MAX_AGE}`;
const clearTokenCookie = () => `${GCOOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
const stateCookie = (v) => `${SCOOKIE}=${v}; Path=/api/google; HttpOnly; Secure; SameSite=Lax; Max-Age=600`;
const clearStateCookie = () => `${SCOOKIE}=; Path=/api/google; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
const getToken = (req) => { const v = readCookie(req, GCOOKIE); return v && configured() ? unseal(v) : null; };
/** The agency connection from GOOGLE_AGENCY_TOKEN, or null. */
const SHARED_PATH = 'google/shared-connection.txt';
const shared = { tok: null, at: 0 };
let blobLib = null;
const blob = () => { if (!E.BLOB_READ_WRITE_TOKEN) return null; try { return (blobLib = blobLib || require('@vercel/blob')); } catch (e) { return null; } };
/** Load the shared connection saved in Vercel Blob (cached for 60 s per warm instance). */
async function loadShared(force) {
  if (!force && Date.now() - shared.at < 60000) return shared.tok;
  const b = blob(); if (!b || !configured()) { shared.at = Date.now(); return (shared.tok = null); }
  try {
    const r = await b.get(SHARED_PATH, { access: 'private', useCache: false });
    if (r && r.statusCode === 200 && r.stream) { const t = unseal((await new Response(r.stream).text()).trim()); shared.tok = t && t.rt ? t : null; }
    else shared.tok = null;
  } catch (e) { /* keep the last known value */ }
  shared.at = Date.now();
  return shared.tok;
}
/** Save a Google connection as the shared one for every login. */
async function saveShared(tok) {
  const b = blob(); if (!b) return false;
  const t = { rt: tok.rt, email: tok.email, scopes: tok.scopes || null, at_connected: tok.at_connected || new Date().toISOString() };
  await b.put(SHARED_PATH, seal(t), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'text/plain', cacheControlMaxAge: 60 });
  shared.tok = t; shared.at = Date.now(); agencyAt.at = null;
  return true;
}
/** The shared Google connection: GOOGLE_AGENCY_TOKEN if set, else the one saved in Blob (call loadShared() first). */
const agencyToken = () => {
  if (!configured()) return null;
  if (E.GOOGLE_AGENCY_TOKEN) { const t = unseal(String(E.GOOGLE_AGENCY_TOKEN).trim()); if (t && t.rt) return t; }
  return shared.tok && shared.tok.rt ? shared.tok : null;
};
/** The Google connection a request may use: the agency connection (one Google account for every dashboard) whenever
    it is set; before it is set, only the master dashboard can use its own browser connection. */
function tokenFor(req) {
  const t = L.tenantOf(req);
  if (!t) return null;
  const a = agencyToken();
  if (a) return Object.assign({ source: 'agency' }, a);
  if (t.kind === 'main') { const own = getToken(req); if (own && own.rt) return Object.assign({ source: 'browser' }, own); }
  return null;
}

async function postForm(url, form) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() });
  let j = null; try { j = await r.json(); } catch (e) { /* ignore */ }
  return { ok: r.ok, status: r.status, j: j || {} };
}
function decodeIdToken(t) { // came straight from Google's token endpoint over TLS, so claims are trusted (OIDC core 3.1.3.7)
  try { return JSON.parse(Buffer.from(String(t).split('.')[1], 'base64url').toString('utf8')); } catch (e) { return {}; }
}

const health = { rt: null, error: null, at: 0 }; // last refresh refusal for the shared connection, per warm instance
const agencyAt = { at: null, exp: 0 }; // access token for the agency connection, per warm instance
/** Valid access token for this request, refreshing it if needed. Returns {at, tok, setCookie?} or throws {status, message}. */
async function accessToken(req) {
  await loadShared();
  // a master browser connection becomes the shared one automatically
  const who = L.tenantOf(req);
  if (who && who.kind === 'main' && !agencyToken()) { const own = getToken(req); if (own && own.rt) { try { await saveShared(own); } catch (e) { /* keep using the browser connection */ } } }
  let tok = tokenFor(req);
  if (!tok || !tok.rt) {
    const t = L.tenantOf(req);
    const e = new Error(t && t.kind !== 'main' ? 'Google Analytics and Search Console are not connected yet. The master dashboard connects Google once for every dashboard.' : 'Google is not connected in this browser. Use “Continue with Google”.');
    e.status = 409; e.code = 'google_not_connected'; throw e;
  }
  if (tok.source === 'agency') {
    if (agencyAt.at && agencyAt.exp - 60 > Date.now() / 1000) return { at: agencyAt.at, tok };
  } else if (tok.at && tok.exp && tok.exp - 60 > Date.now() / 1000) return { at: tok.at, tok };
  let r = await postForm(URLS.token, { client_id: E.GOOGLE_CLIENT_ID, client_secret: E.GOOGLE_CLIENT_SECRET, refresh_token: tok.rt, grant_type: 'refresh_token' });
  if ((!r.ok || !r.j.access_token) && tok.source === 'agency') {
    // Another instance may already hold a newer shared connection (the master just reconnected): re-read it, retry once.
    await loadShared(true);
    const fresh = agencyToken();
    if (fresh && fresh.rt && fresh.rt !== tok.rt) {
      tok = Object.assign({ source: 'agency' }, fresh);
      r = await postForm(URLS.token, { client_id: E.GOOGLE_CLIENT_ID, client_secret: E.GOOGLE_CLIENT_SECRET, refresh_token: tok.rt, grant_type: 'refresh_token' });
    }
  }
  if (!r.ok || !r.j.access_token) {
    const why = r.j.error || r.status;
    if (tok.source === 'agency') {
      if (r.status === 400 || r.status === 401) { health.rt = tok.rt; health.error = String(why); health.at = Date.now(); }
      const e = new Error('The shared Google connection expired or was revoked (' + why + '). The master dashboard needs to connect Google again.');
      e.status = 409; e.code = 'google_not_connected'; e.reconnect = '/api/google/login'; e.expired = true; throw e;
    }
    const e = new Error('Google sign-in expired or was revoked (' + why + '). Connect Google again.');
    e.status = 401; e.code = 'google_reauth'; e.clear = true; e.reconnect = '/api/google/login'; throw e;
  }
  if (tok.source === 'agency' && health.rt === tok.rt) { health.rt = null; health.error = null; }
  const exp = Math.floor(Date.now() / 1000) + (r.j.expires_in || 3600);
  if (tok.source === 'agency') { agencyAt.at = r.j.access_token; agencyAt.exp = exp; return { at: agencyAt.at, tok }; }
  const nt = Object.assign({}, tok, { at: r.j.access_token, exp }); delete nt.source;
  return { at: nt.at, tok: nt, setCookie: tokenCookie(nt) };
}
/** Whether Google still accepts the shared connection. Uses the cached access token when there is one; otherwise one
    refresh call. Returns {connected, email, since, expired?, error?, verified}. A network failure is reported as
    connected but unverified, never as expired. */
async function sharedHealth() {
  await loadShared();
  const t = agencyToken();
  if (!t) return { connected: false };
  const base = { email: t.email, since: t.at_connected || null };
  if (agencyAt.at && agencyAt.exp - 60 > Date.now() / 1000) return Object.assign({ connected: true, verified: true }, base);
  if (health.rt === t.rt && Date.now() - health.at < 120000) return Object.assign({ connected: false, expired: true, error: health.error, verified: true }, base);
  try {
    const r = await postForm(URLS.token, { client_id: E.GOOGLE_CLIENT_ID, client_secret: E.GOOGLE_CLIENT_SECRET, refresh_token: t.rt, grant_type: 'refresh_token' });
    if (r.ok && r.j.access_token) { agencyAt.at = r.j.access_token; agencyAt.exp = Math.floor(Date.now() / 1000) + (r.j.expires_in || 3600); health.rt = null; return Object.assign({ connected: true, verified: true }, base); }
    if (r.status === 400 || r.status === 401) { health.rt = t.rt; health.error = String(r.j.error || r.status); health.at = Date.now(); return Object.assign({ connected: false, expired: true, error: health.error, verified: true }, base); }
    return Object.assign({ connected: true, verified: false }, base);
  } catch (e) { return Object.assign({ connected: true, verified: false }, base); }
}
async function gapi(at, url, body) {
  const r = await fetch(url, { method: body ? 'POST' : 'GET', headers: Object.assign({ Authorization: 'Bearer ' + at }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch (e) { /* ignore */ }
  if (!r.ok) {
    const msg = (j && j.error && (j.error.message || j.error.status)) || ('HTTP ' + r.status);
    const e = new Error(msg); e.status = r.status === 401 ? 401 : r.status === 403 ? 403 : 502; throw e;
  }
  return j || {};
}

/* ---------- which domain a GA4 property belongs to (its web data stream), cached per warm instance ---------- */
const ga4Dom = new Map();
async function ga4Domains(at, id) {
  const c = ga4Dom.get(id);
  if (c && c.exp > Date.now()) return c.doms;
  const j = await gapi(at, URLS.admin + '/' + id + '/dataStreams?pageSize=20');
  const doms = (j.dataStreams || []).map((s) => s.webStreamData && L.rootOf(s.webStreamData.defaultUri)).filter(Boolean);
  ga4Dom.set(id, { doms, exp: Date.now() + 6 * 3600 * 1000 });
  return doms;
}
/** Throws 403 unless the GA4 property / Search Console site in the request belongs to the login. */
async function guard(t, at, b) {
  if (!b || typeof b !== 'object' || b.id == null || b.id === '') return;
  const id = String(b.id);
  let ok;
  if (/^properties\/\d+$/.test(id)) { let doms = []; try { doms = await ga4Domains(at, id); } catch (e) { doms = []; } ok = doms.some((d) => L.domainAllowed(t, d)); }
  else ok = L.domainAllowed(t, id);
  if (!ok) { const e = new Error('This login does not have access to that property.'); e.status = 403; e.code = 'not_your_property'; throw e; }
}
/** GA4 properties (with their website URL) and Search Console sites visible to a Google connection. */
async function listProps(at) {
  const ga4 = [], gsc = [], errors = {};
  try {
    let pageToken = '';
    for (let i = 0; i < 10; i++) {
      const j = await gapi(at, URLS.admin + '/accountSummaries?pageSize=200' + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''));
      (j.accountSummaries || []).forEach((a) => (a.propertySummaries || []).forEach((p) => ga4.push({ id: p.property, name: p.displayName, account: a.displayName })));
      if (!j.nextPageToken) break; pageToken = j.nextPageToken;
    }
  } catch (e) { errors.ga4 = e.message; }
  // website URL of each GA4 property (from its web data stream), so GA4 can be matched to a domain
  const list = ga4.slice(0, 120);
  for (let i = 0; i < list.length; i += 8) {
    await Promise.all(list.slice(i, i + 8).map(async (p) => {
      try { const d = await ga4Domains(at, p.id); if (d.length) { p.uri = 'https://' + d[0] + '/'; p.domains = d; } } catch (e) { /* stream list is optional */ }
    }));
  }
  try {
    const j = await gapi(at, URLS.gsc + '/sites');
    (j.siteEntry || []).filter((s) => s.permissionLevel !== 'siteUnverifiedUser').forEach((s) => gsc.push({ site: s.siteUrl, permission: s.permissionLevel }));
  } catch (e) { errors.gsc = e.message; }
  return { ga4, gsc, errors };
}
/** Keep only the login's own GA4 properties and Search Console sites. */
function filterProps(t, out) {
  return Object.assign({}, out, {
    ga4: (out.ga4 || []).filter((p) => (p.domains || []).some((d) => L.domainAllowed(t, d))).map((p) => { const o = Object.assign({}, p); delete o.domains; if (t.kind !== 'main') o.account = 'Agency connection'; return o; }),
    gsc: (out.gsc || []).filter((s) => L.domainAllowed(t, s.site)),
  });
}

/** Wrap a handler that needs dashboard sign-in + a Google token. fn(req, at, tok, login) */
const withGoogle = (fn) => async (req, res) => {
  if (!configured()) return L.send(res, 503, { error: 'Google sign-in is not configured: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel, then redeploy.', code: 'google_not_configured' });
  await L.prime();
  const login = L.tenantOf(req);
  if (!login) return L.send(res, 401, { error: 'Sign in required' });
  let t;
  try { t = await accessToken(req); } catch (e) { return L.send(res, e.status || 401, { error: e.message, code: e.code, reconnect: e.reconnect && login.kind === 'main' ? e.reconnect : undefined }, e.clear ? { 'Set-Cookie': clearTokenCookie() } : undefined); }
  const headers = t.setCookie ? { 'Set-Cookie': t.setCookie } : undefined;
  try {
    let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = null; } }
    let semKey = null;
    if (b && b.kind === 'semcmp') {
      if (login.kind === 'main') { const e = new Error('Semrush is turned off for the master dashboard. Client and Partner Group logins use Semrush.'); e.status = 403; e.code = 'semrush_master_off'; throw e; }
      const prop = L.rootOf(b.domain);
      if (!prop || !L.domainAllowed(login, prop)) { const e = new Error('This login does not have access to that property.'); e.status = 403; e.code = 'not_your_property'; throw e; }
      await L.loadSemKeys(); semKey = L.semrushKeyFor(prop);
      if (!semKey) { const e = new Error('No Semrush API key is set for ' + prop + '. The master dashboard can add one in Client logins → Semrush key.'); e.status = 403; e.code = 'semrush_no_key'; throw e; }
      patchFetch();
    }
    await guard(login, t.at, b);
    const out = semKey ? await semALS.run(semKey, () => fn(req, t.at, t.tok, login)) : await fn(req, t.at, t.tok, login);
    return L.send(res, 200, out, headers);
  } catch (e) {
    return L.send(res, e.status && e.status < 600 ? e.status : 502, { error: e.message || 'Google request failed', code: e.code }, headers);
  }
};

module.exports = { URLS, SCOPES, configured, appUrl, redirectUri, allowedDomains, emailAllowed, seal, unseal, readCookie, tokenCookie, clearTokenCookie, stateCookie, clearStateCookie, getToken, agencyToken, loadShared, saveShared, tokenFor, postForm, decodeIdToken, accessToken, sharedHealth, gapi, guard, listProps, filterProps, withGoogle, SCOOKIE };
