// Shared server helpers: password session cookie (one login per client) + Semrush MCP client (API-key auth).
// Secrets come only from Vercel environment variables and never reach the browser.
//
// Logins (added 2026-10-26):
//   DASHBOARD_PASSWORD        → the master dashboard: every property the shared Google account can see (GA4 + Search
//                               Console; Semrush where a key exists), and it creates / removes client logins from the page.
//   PARTNER_GROUP_PASSWORD    → the Partner Group login; MAIN_DOMAINS below with Semrush + GA4 + Search Console.
//   Client logins             → one per property, created in the master dashboard (stored hashed in the private Vercel
//                               Blob store, logins/clients.json) or as CLIENT_PW_<DOMAIN_KEY> env vars; that domain only
//                               (and its subdomains), GA4 + Search Console.
//   Semrush: Partner Group sites use SEMRUSH_API_KEY; any other property uses the Semrush key saved for it in the
//   master dashboard (any login that can see the property may use it); without a key, no Semrush.
//     DOMAIN_KEY = the domain in capitals with "." → "_" and "-" → "__"
//     e.g. CLIENT_PW_EXAMPLE_IO → example.io, CLIENT_PW_MY__SITE_COM → my-site.com
// The session cookie carries the login (tenant) and is signed together with that login's current password,
// so changing a password signs out everyone who used the old one.
const crypto = require('crypto');

const COOKIE = 'seoos_session';
const MAX_AGE = 7 * 24 * 3600; // seconds

const MAIN_DOMAINS = [
  ['site-a.example', 'Site A'], ['site-b.example', 'Site B'], ['site-c.example', 'Site C'], ['site-d.example', 'Site D'],
  ['site-e.example', 'Site E'], ['site-f.example', 'Site F'],
  ['site-g.example', 'Site G'],
  ['site-h.example', 'Site H'], ['site-i.example', 'Site I'], ['partner-group.example', 'Partner Group'], ['site-j.example', 'Site J'],
  ['site-k.example', 'Site K'], ['site-l.example', 'Site L'],
];
const MAIN_NAME = process.env.MAIN_LOGIN_NAME || 'Master dashboard';
const GROUP = { id: 'partner', env: 'PARTNER_GROUP_PASSWORD', name: 'Partner Group' };
const PREFIX = 'CLIENT_PW_';

const rootOf = (s) => {
  let d = String(s || '').trim().toLowerCase();
  if (d.startsWith('sc-domain:')) d = d.slice(10);
  d = d.replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/^www\./, '').replace(/\.$/, '');
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d) ? d : null;
};
const envKeyOf = (domain) => PREFIX + String(domain).toUpperCase().replace(/-/g, '__').replace(/\./g, '_');
const domainOfKey = (k) => rootOf(k.slice(PREFIX.length).toLowerCase().replace(/__/g, '\u0000').replace(/_/g, '.').replace(/\u0000/g, '-'));
function clients() {
  return Object.keys(process.env).filter((k) => k.startsWith(PREFIX) && process.env[k]).map((k) => ({ env: k, domain: domainOfKey(k) })).filter((c) => c.domain);
}

/* ---------- client logins created in the master dashboard (Vercel Blob, private store) ---------- */
const STORE_PATH = 'logins/clients.json';
const store = { recs: null, at: 0 };
let blobLib = null;
const blob = () => { if (!process.env.BLOB_READ_WRITE_TOKEN) return null; try { return (blobLib = blobLib || require('@vercel/blob')); } catch (e) { return null; } };
/** Load the client logins (cached 30 s per warm instance). Call before tenantOf() so removed logins stop working at once. */
async function prime(force) {
  if (!force && store.recs && Date.now() - store.at < 30000) return store.recs;
  const b = blob();
  if (!b) { store.recs = {}; store.at = Date.now(); return store.recs; }
  try {
    const r = await b.get(STORE_PATH, { access: 'private', useCache: false });
    store.recs = r && r.statusCode === 200 && r.stream ? JSON.parse(await new Response(r.stream).text()) || {} : {};
  } catch (e) { if (!store.recs) return {}; }
  store.at = Date.now();
  return store.recs;
}
async function saveRecs(recs) {
  const b = blob(); if (!b) { const e = new Error('Login storage is not set up (BLOB_READ_WRITE_TOKEN is missing).'); e.status = 503; throw e; }
  await b.put(STORE_PATH, JSON.stringify(recs), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json', cacheControlMaxAge: 60 });
  store.recs = recs; store.at = Date.now();
}
const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString('base64url');
async function setClientLogin(domain, pw) {
  const d = rootOf(domain);
  if (!d) { const e = new Error('Choose a valid website.'); e.status = 400; throw e; }
  if (typeof pw !== 'string' || pw.length < 8 || pw.length > 200) { const e = new Error('Use a password of at least 8 characters.'); e.status = 400; throw e; }
  if ([process.env.DASHBOARD_PASSWORD, process.env[GROUP.env]].some((x) => x && safeEqual(pw, x))) { const e = new Error('That password is already used by another login. Choose a different one.'); e.status = 400; throw e; }
  const recs = Object.assign({}, await prime(true));
  const salt = crypto.randomBytes(16).toString('base64url');
  recs[d] = { salt, hash: hashPw(pw, salt), v: crypto.randomBytes(6).toString('base64url'), updated: new Date().toISOString() };
  await saveRecs(recs);
  return d;
}
async function removeClientLogin(domain) {
  const d = rootOf(domain);
  const recs = Object.assign({}, await prime(true));
  if (!d || !recs[d]) return false;
  delete recs[d]; await saveRecs(recs); return true;
}
const uiClients = () => Object.keys(store.recs || {}).map((d) => ({ domain: d, updated: store.recs[d].updated }));

/* ---------- Semrush API key per property (Partner Group sites use SEMRUSH_API_KEY; others a key set in the master
   dashboard, stored AES-256-GCM encrypted in the private Blob store, semrush/keys.json) ---------- */
const SEM_PATH = 'semrush/keys.json';
const sem = { recs: null, at: 0 };
const semCipherKey = () => crypto.createHash('sha256').update('seo-os-semrush-v1:' + (process.env.TOKEN_ENCRYPTION_KEY || process.env.DASHBOARD_PASSWORD || '') + ':' + (process.env.GOOGLE_CLIENT_SECRET || '')).digest();
function enc(s) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', semCipherKey(), iv); const e = Buffer.concat([c.update(String(s), 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), e]).toString('base64url'); }
function dec(s) { try { const b = Buffer.from(String(s), 'base64url'); const d = crypto.createDecipheriv('aes-256-gcm', semCipherKey(), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); } catch (e) { return null; } }
async function loadSemKeys(force) {
  if (!force && sem.recs && Date.now() - sem.at < 30000) return sem.recs;
  const b = blob();
  if (!b) { sem.recs = {}; sem.at = Date.now(); return sem.recs; }
  try {
    const r = await b.get(SEM_PATH, { access: 'private', useCache: false });
    sem.recs = r && r.statusCode === 200 && r.stream ? JSON.parse(await new Response(r.stream).text()) || {} : {};
  } catch (e) { if (!sem.recs) return {}; }
  sem.at = Date.now();
  return sem.recs;
}
async function saveSem(recs) {
  const b = blob(); if (!b) { const e = new Error('Storage is not set up (BLOB_READ_WRITE_TOKEN is missing).'); e.status = 503; throw e; }
  await b.put(SEM_PATH, JSON.stringify(recs), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json', cacheControlMaxAge: 60 });
  sem.recs = recs; sem.at = Date.now();
}
const inGroup = (d) => MAIN_DOMAINS.some(([m]) => d === m || d.endsWith('.' + m));
/** Semrush API key for a property: Partner Group → SEMRUSH_API_KEY; other properties → their own key, or null. Call loadSemKeys() first. */
function semrushKeyFor(domain) {
  const d = rootOf(domain); if (!d) return null;
  if (inGroup(d)) return process.env.SEMRUSH_API_KEY || null;
  const recs = sem.recs || {};
  const hit = recs[d] || Object.entries(recs).filter(([k]) => d.endsWith('.' + k)).map(([, v]) => v)[0];
  return hit ? dec(hit.k) : null;
}
async function setSemrushKey(domain, key) {
  const d = rootOf(domain);
  if (!d) { const e = new Error('Choose a valid website.'); e.status = 400; throw e; }
  if (inGroup(d)) { const e = new Error('Partner Group sites use the shared Semrush key from Vercel (SEMRUSH_API_KEY).'); e.status = 400; throw e; }
  const k = String(key || '').trim();
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(k)) { const e = new Error('That does not look like a Semrush API key (Semrush → Subscription info → API units → API key).'); e.status = 400; throw e; }
  const recs = Object.assign({}, await loadSemKeys(true));
  recs[d] = { k: enc(k), last4: k.slice(-4), updated: new Date().toISOString() };
  await saveSem(recs);
  return d;
}
async function removeSemrushKey(domain) {
  const d = rootOf(domain); const recs = Object.assign({}, await loadSemKeys(true));
  if (!d || !recs[d]) return false; delete recs[d]; await saveSem(recs); return true;
}
const semrushKeys = () => Object.keys(sem.recs || {}).map((d) => ({ domain: d, last4: sem.recs[d].last4, updated: sem.recs[d].updated }));
/** Login description: {id, kind, name, domains[]} */
function tenantById(id) {
  if (id === 'main') return process.env.DASHBOARD_PASSWORD ? { id: 'main', kind: 'main', name: MAIN_NAME, all: true, domains: [], names: Object.fromEntries(MAIN_DOMAINS), semrush: false } : null;
  if (String(id).startsWith('c:')) { // client login from the master dashboard: c:<domain>:<version>
    const m = String(id).match(/^c:([a-z0-9.-]+):([A-Za-z0-9_-]+)$/); if (!m) return null;
    const rec = store.recs && store.recs[m[1]];
    if (store.recs && (!rec || rec.v !== m[2])) return null; // removed or password changed
    return { id, kind: 'client', name: m[1].charAt(0).toUpperCase() + m[1].slice(1), domains: [m[1]], v: m[2], names: {}, semrush: false };
  }
  if (id === GROUP.id) return process.env.DASHBOARD_PASSWORD && process.env[GROUP.env] ? { id: GROUP.id, kind: 'group', name: GROUP.name, domains: MAIN_DOMAINS.map((d) => d[0]), names: Object.fromEntries(MAIN_DOMAINS), env: GROUP.env, semrush: true } : null;
  const c = clients().find((x) => x.domain === id);
  if (!c) return null;
  return { id: c.domain, kind: 'client', name: c.domain.charAt(0).toUpperCase() + c.domain.slice(1), domains: [c.domain], env: c.env, names: {}, semrush: false };
}
const pwOf = (t) => (t.kind === 'main' ? process.env.DASHBOARD_PASSWORD : process.env[t.env]);
/** Is this domain (or URL / sc-domain:) inside the login's domains? Subdomains count. */
function domainAllowed(t, s) {
  const d = rootOf(s);
  if (!t || !d) return false;
  if (t.all) return true;
  return t.domains.some((a) => d === a || d.endsWith('.' + a));
}

function secret() {
  const pw = process.env.DASHBOARD_PASSWORD;
  if (!pw) return null;
  return crypto.createHash('sha256').update('seo-os-v2:' + pw + ':' + (process.env.SEMRUSH_API_KEY || '')).digest();
}
const fp = (t) => (t.v ? 'v:' + t.v : crypto.createHash('sha256').update('pw:' + pwOf(t)).digest('base64url').slice(0, 16));
function sign(exp, tid, t) {
  return crypto.createHmac('sha256', secret()).update(exp + '.' + tid + '.' + fp(t)).digest('base64url');
}
function newSessionCookie(id) {
  const t = tenantById(id || 'main');
  if (!t || !secret()) throw new Error('Unknown login');
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE;
  const tid = Buffer.from(t.id).toString('base64url');
  return `${COOKIE}=${exp}.${tid}.${sign(exp, tid, t)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${MAX_AGE}`;
}
function clearCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
/** The signed-in login for this request, or null. */
function tenantOf(req) {
  if (req && req._tenant !== undefined) return req._tenant;
  let out = null;
  try {
    if (secret()) {
      const raw = String(req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(COOKIE + '='));
      const parts = raw ? raw.slice(COOKIE.length + 1).split('.') : [];
      if (parts.length === 3 && /^\d+$/.test(parts[0]) && Number(parts[0]) >= Date.now() / 1000) {
        const id = Buffer.from(parts[1], 'base64url').toString('utf8');
        const t = tenantById(id);
        if (t) {
          const a = Buffer.from(parts[2]), b = Buffer.from(sign(parts[0], parts[1], t));
          if (a.length === b.length && crypto.timingSafeEqual(a, b)) out = t;
        }
      }
    }
  } catch (e) { out = null; }
  if (req) req._tenant = out;
  return out;
}
const isAuthed = (req) => tenantOf(req);
/** Which login does this password open? (master first, then Partner Group, then clients) */
async function loginFor(pw) {
  if (!pw) return null;
  let hit = null;
  if (process.env.DASHBOARD_PASSWORD && safeEqual(pw, process.env.DASHBOARD_PASSWORD)) hit = 'main';
  if (process.env[GROUP.env] && safeEqual(pw, process.env[GROUP.env]) && !hit) hit = GROUP.id;
  clients().forEach((c) => { if (safeEqual(pw, process.env[c.env]) && !hit) hit = c.domain; }); // compare all, so timing does not reveal which
  const recs = await prime(true);
  Object.keys(recs).forEach((d) => { const r = recs[d]; if (r && r.salt && safeEqual(hashPw(pw, r.salt), r.hash) && !hit) hit = 'c:' + d + ':' + r.v; });
  return hit;
}
function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}
function send(res, status, obj, headers) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  Object.entries(headers || {}).forEach(([k, v]) => res.setHeader(k, v));
  res.end(JSON.stringify(obj));
}
function notConfigured(res) {
  const miss = ['DASHBOARD_PASSWORD', 'SEMRUSH_API_KEY'].filter((k) => !process.env[k]);
  return send(res, 503, { error: 'Not configured: set ' + miss.join(' and ') + ' in Vercel → Project → Settings → Environment Variables, then redeploy.', missing: miss });
}

/* ---------------- Semrush MCP over streamable HTTP ---------------- */
const MCP_URL = process.env.SEMRUSH_MCP_URL || 'https://mcp.semrush.com/v2/mcp';
const sessions = new Map(); // MCP session per API key, reused while the function instance stays warm
let rpcId = 1;

async function rpc(method, params, sid, isNotification, apiKey) {
  const body = { jsonrpc: '2.0', method, params };
  if (!isNotification) body.id = rpcId++;
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    Authorization: 'Apikey ' + (apiKey || process.env.SEMRUSH_API_KEY),
    'MCP-Protocol-Version': '2025-06-18',
  };
  if (sid) headers['Mcp-Session-Id'] = sid;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 55000);
  let r;
  try { r = await fetch(MCP_URL, { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal }); }
  finally { clearTimeout(t); }
  const newSid = r.headers.get('mcp-session-id') || sid;
  if (isNotification) return { sid: newSid };
  const text = await r.text();
  if (!r.ok) { const e = new Error(`Semrush MCP HTTP ${r.status}: ${text.slice(0, 300)}`); e.status = r.status; throw e; }
  let msg = null;
  if ((r.headers.get('content-type') || '').includes('text/event-stream')) {
    // take the JSON-RPC response that answers our id
    text.split(/\r?\n/).filter((l) => l.startsWith('data:')).forEach((l) => {
      try { const j = JSON.parse(l.slice(5).trim()); if (j && j.id === body.id) msg = j; } catch (e) { /* ignore keep-alives */ }
    });
  } else msg = JSON.parse(text);
  if (!msg) throw new Error('Semrush MCP returned no response for ' + method);
  if (msg.error) { const e = new Error('Semrush MCP: ' + (msg.error.message || JSON.stringify(msg.error))); e.rpc = msg.error; throw e; }
  return { result: msg.result, sid: newSid };
}
async function connect(apiKey) {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'seo-os-dashboard', version: '1.0.0' } }, null, false, apiKey);
  await rpc('notifications/initialized', {}, init.sid, true, apiKey);
  const sid = init.sid || 'stateless';
  sessions.set(apiKey || '', sid);
  return sid;
}
async function callTool(name, args, apiKey) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const sid = sessions.get(apiKey || '') || (await connect(apiKey));
    try {
      const { result } = await rpc('tools/call', { name, arguments: args }, sid === 'stateless' ? null : sid, false, apiKey);
      return result;
    } catch (e) {
      // expired session → reconnect once
      if (attempt === 0 && (e.status === 404 || e.status === 400 || /session/i.test(e.message))) { sessions.delete(apiKey || ''); continue; }
      throw e;
    }
  }
}

/* small in-memory cache per warm instance, to avoid re-spending Semrush API units */
const cache = new Map();
const TTL = 6 * 3600 * 1000;
function cacheGet(k) { const v = cache.get(k); if (v && v.exp > Date.now()) return v.val; cache.delete(k); return null; }
function cacheSet(k, val) { if (cache.size > 300) cache.delete(cache.keys().next().value); cache.set(k, { val, exp: Date.now() + TTL }); }

module.exports = { GROUP, prime, loadSemKeys, semrushKeyFor, setSemrushKey, removeSemrushKey, semrushKeys, inGroup, setClientLogin, removeClientLogin, uiClients, isAuthed, tenantOf, tenantById, loginFor, clients, envKeyOf, domainAllowed, rootOf, MAIN_DOMAINS, newSessionCookie, clearCookie, safeEqual, send, notConfigured, callTool, cacheGet, cacheSet };
