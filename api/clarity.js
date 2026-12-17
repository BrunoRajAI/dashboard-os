// Microsoft Clarity (added 2026-10-29): Data Export API, GET https://www.clarity.ms/export-data/api/v1/project-live-insights
// with "Authorization: Bearer <project API token>". Clarity gives one token per Clarity project (= per website), the last
// 1-3 days only, up to 3 dimensions, 1,000 rows and 10 requests per project per day, so every answer is cached in the
// private Blob store and the dashboard counts its own requests per website per UTC day.
//
// Token per website (never sent to the browser):
//   1. Vercel env CLARITY_TOKEN_<DOMAIN_KEY>   e.g. CLARITY_TOKEN_EXAMPLE_COM (domain in capitals, "." → "_", "-" → "__")
//   2. Vercel env CLARITY_API_TOKEN together with CLARITY_DOMAIN=<that website>   (single-site setup)
//   2b. Vercel env CLARITY_API_TOKEN, CLARITY_API_TOKEN_2, ... without CLARITY_DOMAIN: the dashboard finds each token's
//       website itself. On first use (master or group login only) it asks Clarity for the last 3 days by URL and picks
//       the root domain with the most sessions; the match is kept in Blob clarity/env-map.json (keyed by a hash of the
//       token) and that token is then only used for that website. The detection answer is saved as that site's
//       "Pages, last 72 h" view, so the request is not wasted.
//   3. A token saved in the dashboard (master: any website; a client login: its own website), AES-256-GCM encrypted in
//      Blob clarity/keys.json.
// A token is only ever used for the website it was saved for; there is no fallback to another site's token.
//
// GET  ?domain=d&status=1                  → token source, last 4, quota used today, cached views
// GET  ?domain=d&days=1|2|3&dims=URL,Device[&fresh=1] → metrics (cached up to 6 h unless fresh=1 and quota is left)
// GET  ?domain=d&history=1                  → saved daily snapshots (each "last 24 hours" overview fetch is kept)
// POST ?settoken=1 {domain, token} / ?deltoken=1 {domain}
// Privacy: query strings and fragments are removed from every URL value before it is cached or returned.
const crypto = require('crypto');
const L = require('./_lib');

const API = 'https://www.clarity.ms/export-data/api/v1/project-live-insights';
const DIMS = ['Browser', 'Device', 'Country/Region', 'OS', 'Source', 'Medium', 'Campaign', 'Channel', 'URL'];
const LIMIT = 10;            // Clarity: 10 requests per project per day
const TTL = 6 * 3600e3;      // reuse a cached answer for 6 hours
const KEYS = 'clarity/keys.json';
const E = process.env;

let blobLib = null;
const blob = () => { if (!E.BLOB_READ_WRITE_TOKEN) return null; try { return (blobLib = blobLib || require('@vercel/blob')); } catch (e) { return null; } };
async function getJ(path) {
  const b = blob(); if (!b) return null;
  try { const r = await b.get(path, { access: 'private', useCache: false }); return r && r.statusCode === 200 && r.stream ? JSON.parse(await new Response(r.stream).text()) : null; } catch (e) { return null; }
}
async function putJ(path, obj) {
  const b = blob(); if (!b) { const e = new Error('Storage is not set up (BLOB_READ_WRITE_TOKEN is missing).'); e.status = 503; throw e; }
  await b.put(path, JSON.stringify(obj), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json', cacheControlMaxAge: 60 });
}

/* ---------- tokens ---------- */
const ck = () => crypto.createHash('sha256').update('dashos-clarity-v1:' + (E.TOKEN_ENCRYPTION_KEY || E.DASHBOARD_PASSWORD || '') + ':' + (E.GOOGLE_CLIENT_SECRET || '')).digest();
function enc(s) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', ck(), iv); const x = Buffer.concat([c.update(String(s), 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), x]).toString('base64url'); }
function dec(s) { try { const b = Buffer.from(String(s), 'base64url'); const d = crypto.createDecipheriv('aes-256-gcm', ck(), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); } catch (e) { return null; } }
const envName = (d) => 'CLARITY_TOKEN_' + String(d).toUpperCase().replace(/-/g, '__').replace(/\./g, '_');
const TOKEN_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/; // Clarity tokens are JWTs
async function tokenFor(d, detect) {
  if (E[envName(d)]) return { token: E[envName(d)].trim(), source: 'env', name: envName(d) };
  if (E.CLARITY_API_TOKEN && L.rootOf(E.CLARITY_DOMAIN) === d) return { token: E.CLARITY_API_TOKEN.trim(), source: 'env', name: 'CLARITY_API_TOKEN' };
  const map = await envMap(detect);
  const covers = (m) => (m && (m.domains || (m.domain ? [{ domain: m.domain }] : [])).map((x) => x.domain)) || [];
  const t = envTokens().find((x) => covers(map[hashTok(x.token)]).some((md) => md === d || d.endsWith('.' + md)));
  if (t) return { token: t.token, source: 'env', name: t.name, detected: true, projectDomains: covers(map[hashTok(t.token)]) };
  const recs = (await getJ(KEYS)) || {};
  const r = recs[d];
  if (r && r.k) { const t = dec(r.k); if (t) return { token: t, source: 'saved', last4: r.last4, updated: r.updated }; }
  return null;
}
/* ---------- Vercel tokens without a website: detect the website from the page URLs Clarity returns ---------- */
const MAP = 'clarity/env-map.json';
const envTokens = () => Object.keys(E).filter((k) => /^CLARITY_API_TOKEN(_[A-Z0-9]+)?$/.test(k) && E[k] && E[k].trim()).sort().map((k) => ({ name: k, token: E[k].trim() }));
let detecting = null;
function domainFromMetrics(metrics) {
  const score = {};
  (metrics || []).forEach((m) => (m.rows || []).forEach((r) => {
    const uk = Object.keys(r).find((k) => /url/i.test(k) && typeof r[k] === 'string'); if (!uk) return;
    let host = ''; try { host = new URL(r[uk]).hostname; } catch (e) { return; }
    const d = L.rootOf(host); if (!d) return;
    const w = [r.totalSessionCount, r.sessionsCount, r.visitsCount].find((x) => typeof x === 'number');
    score[d] = (score[d] || 0) + (w != null ? w : 1);
  }));
  const top = Object.entries(score).sort((a, b) => b[1] - a[1]);
  if (!top.length) return null;
  const total = top.reduce((a, x) => a + x[1], 0);
  // every website with at least 5% of the project's sessions (one Clarity project can track several domains)
  const domains = top.filter((x, i) => i === 0 || x[1] / total >= 0.05).map(([d, v]) => ({ domain: d, share: Math.round((v / total) * 1000) / 10 }));
  return { domain: top[0][0], share: top[0][1] / total, domains };
}
async function envMap(detect) {
  const map = (await getJ(MAP)) || {};
  const todo = envTokens().filter((t) => !(t.name === 'CLARITY_API_TOKEN' && L.rootOf(E.CLARITY_DOMAIN))).filter((t) => { const m = map[hashTok(t.token)]; return !m || (!m.domain && Date.now() - Date.parse(m.at || 0) > 6 * 3600e3); });
  if (!detect || !todo.length) return map;
  if (detecting) return detecting;
  detecting = (async () => {
    const out = Object.assign({}, map);
    for (const t of todo) {
      const h = hashTok(t.token); const at = new Date().toISOString();
      const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 25000);
      try {
        const r = await fetch(API + '?numOfDays=3&dimension1=URL', { headers: { Authorization: 'Bearer ' + t.token, 'Content-Type': 'application/json' }, signal: ctrl.signal });
        const j = await r.json().catch(() => null);
        if (r.status === 401 || r.status === 403) { out[h] = { name: t.name, at, error: 'Clarity rejected this token (' + r.status + ').' }; continue; }
        if (r.status === 429) { out[h] = { name: t.name, at, error: 'Clarity’s daily limit for this token’s project is used up; trying again later.' }; continue; }
        if (!r.ok) { out[h] = { name: t.name, at, error: 'Clarity returned ' + r.status + '.' }; continue; }
        const metrics = normalise(j); const hit = domainFromMetrics(metrics);
        if (!hit) { out[h] = { name: t.name, at, error: 'No page views in the last 3 days, so the website could not be identified yet. Set CLARITY_DOMAIN in Vercel to skip detection.' }; continue; }
        out[h] = { name: t.name, at, domain: hit.domain, share: Math.round(hit.share * 1000) / 10, domains: hit.domains };
        try { await putJ('clarity/' + hit.domain + '/cache/3-URL.json', { at, tok: h, days: 3, dims: ['URL'], metrics }); await bump(hit.domain, false); } catch (e) { /* mapping still saved below */ }
      } catch (e) { out[h] = { name: t.name, at, error: e.name === 'AbortError' ? 'Clarity did not answer in time.' : 'Could not reach Clarity.' }; }
      finally { clearTimeout(tm); }
    }
    try { await putJ(MAP, out); } catch (e) { /* keep in memory for this call */ }
    return out;
  })();
  try { return await detecting; } finally { detecting = null; }
}
async function setToken(d, token) {
  const t = String(token || '').trim();
  if (t.length < 20 || t.length > 4096 || !TOKEN_RE.test(t)) { const e = new Error('That does not look like a Clarity API token. In Clarity open Settings → Data Export → Generate new API token and paste the whole token.'); e.status = 400; throw e; }
  const recs = Object.assign({}, (await getJ(KEYS)) || {});
  recs[d] = { k: enc(t), last4: t.slice(-4), updated: new Date().toISOString() };
  await putJ(KEYS, recs);
}
async function delToken(d) {
  const recs = Object.assign({}, (await getJ(KEYS)) || {});
  if (!recs[d]) return false; delete recs[d]; await putJ(KEYS, recs); return true;
}
// The Clarity project id, if the token's (unverified) JWT payload carries one; used only to build links into Clarity's
// own heatmaps and recordings. The token itself never leaves the server.
function projectIdOf(token) {
  try {
    const p = JSON.parse(Buffer.from(String(token).split('.')[1] || '', 'base64url').toString('utf8'));
    const k = Object.keys(p || {}).find((x) => /project/i.test(x) && /^[A-Za-z0-9_-]{4,64}$/.test(String(p[x])));
    return k ? String(p[k]) : null;
  } catch (e) { return null; }
}
const hashTok = (t) => crypto.createHash('sha256').update(String(t)).digest('hex').slice(0, 12);

/* ---------- quota (requests this dashboard made to Clarity for one website, per UTC day) ---------- */
const utcDay = (t) => new Date(t || Date.now()).toISOString().slice(0, 10);
const nextReset = () => { const d = new Date(); d.setUTCHours(24, 0, 0, 0); return d.toISOString(); };
async function quota(d) {
  const q = (await getJ('clarity/' + d + '/quota.json')) || {};
  return q.day === utcDay() ? { used: q.n || 0, blocked: !!q.blocked } : { used: 0, blocked: false };
}
async function bump(d, blocked) {
  const q = await quota(d);
  await putJ('clarity/' + d + '/quota.json', { day: utcDay(), n: blocked ? Math.max(q.used, LIMIT) : q.used + 1, blocked: blocked || q.blocked });
}

/* ---------- response cleaning ---------- */
const stripUrl = (v) => { const s = String(v); const i = s.search(/[?#]/); return i >= 0 ? s.slice(0, i) : s; };
function cleanRow(o) {
  const out = {};
  Object.keys(o || {}).slice(0, 40).forEach((k) => {
    let v = o[k];
    if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) v = Number(v);
    else if (typeof v === 'string') { v = /url|page/i.test(k) || /^https?:\/\//i.test(v) ? stripUrl(v) : v; v = v.slice(0, 400); }
    else if (typeof v !== 'number' && typeof v !== 'boolean' && v !== null) v = JSON.stringify(v).slice(0, 400);
    out[String(k).slice(0, 60)] = v;
  });
  return out;
}
function normalise(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, 60).map((m) => ({ name: String((m && m.metricName) || 'Metric').slice(0, 80), rows: (Array.isArray(m && m.information) ? m.information : []).slice(0, 1000).map(cleanRow) }));
}

/* ---------- fetch with cache ---------- */
const inflight = new Map();
async function fetchView(d, tok, days, dims, fresh) {
  const id = days + '-' + (dims.length ? dims.map((x) => x.replace(/\W/g, '')).join('_') : 'overview');
  const path = 'clarity/' + d + '/cache/' + id + '.json';
  const cached = await getJ(path);
  const valid = cached && cached.tok === hashTok(tok.token);
  if (valid && !fresh && Date.now() - Date.parse(cached.at) < TTL) return { status: 200, body: { domain: d, days, dims, metrics: cached.metrics, retrievedAt: cached.at, cached: true, quota: await qInfo(d) } };
  const q = await quota(d);
  if (q.blocked || q.used >= LIMIT) {
    if (valid) return { status: 200, body: { domain: d, days, dims, metrics: cached.metrics, retrievedAt: cached.at, cached: true, stale: true, note: 'Clarity’s daily limit of ' + LIMIT + ' requests for this website is used up, so this is the last saved answer. New data is available after ' + nextReset() + '.', quota: await qInfo(d) } };
    return { status: 429, body: { error: 'Clarity allows ' + LIMIT + ' requests per website per day and they are used up for ' + d + '. Try again after ' + nextReset() + ' (UTC midnight).', code: 'clarity_quota', quota: await qInfo(d) } };
  }
  const key = d + '|' + id;
  if (inflight.has(key)) return inflight.get(key);
  const run = (async () => {
    const qs = new URLSearchParams({ numOfDays: String(days) });
    dims.forEach((x, i) => qs.set('dimension' + (i + 1), x));
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 25000);
    let r, j;
    try {
      r = await fetch(API + '?' + qs.toString(), { headers: { Authorization: 'Bearer ' + tok.token, 'Content-Type': 'application/json' }, signal: ctrl.signal });
      j = await r.json().catch(() => null);
    } catch (e) {
      return { status: 502, body: { error: e.name === 'AbortError' ? 'Clarity did not answer within 25 seconds.' : 'Could not reach Clarity: ' + e.message, code: 'clarity_unreachable' } };
    } finally { clearTimeout(t); }
    if (r.status === 429) { await bump(d, true); return valid ? { status: 200, body: { domain: d, days, dims, metrics: cached.metrics, retrievedAt: cached.at, cached: true, stale: true, note: 'Clarity says the daily limit for this website is used up (its count includes requests from other tools using the same Clarity project). This is the last saved answer.', quota: await qInfo(d) } } : { status: 429, body: { error: 'Clarity says the daily limit of ' + LIMIT + ' requests is used up for this website (its count includes requests from other tools using the same Clarity project). Try again after UTC midnight.', code: 'clarity_quota', quota: await qInfo(d) } }; }
    await bump(d, false);
    if (r.status === 401 || r.status === 403) return { status: 400, body: { error: 'Clarity rejected the token for ' + d + ' (' + r.status + '). It may be expired, revoked or for a different Clarity project. Generate a new token in Clarity → Settings → Data Export.', code: 'clarity_token_invalid', quota: await qInfo(d) } };
    if (!r.ok) return { status: 502, body: { error: 'Clarity returned ' + r.status + (j && (j.message || j.error) ? ': ' + String(j.message || j.error).slice(0, 200) : '.'), code: 'clarity_error', quota: await qInfo(d) } };
    const metrics = normalise(j);
    const at = new Date().toISOString();
    try {
      await putJ(path, { at, tok: hashTok(tok.token), days, dims, metrics });
      if (days === 1 && !dims.length) await putJ('clarity/' + d + '/daily/' + utcDay() + '.json', { at, metrics });
    } catch (e) { /* serve without saving */ }
    return { status: 200, body: { domain: d, days, dims, metrics, retrievedAt: at, cached: false, quota: await qInfo(d) } };
  })();
  inflight.set(key, run);
  try { return await run; } finally { inflight.delete(key); }
}
async function qInfo(d) { const q = await quota(d); return { used: q.used, limit: LIMIT, left: q.blocked ? 0 : Math.max(LIMIT - q.used, 0), resetsAt: nextReset() }; }

async function history(d) {
  const b = blob(); if (!b) return [];
  try {
    const l = await b.list({ prefix: 'clarity/' + d + '/daily/', limit: 100 });
    const names = (l.blobs || []).map((x) => x.pathname).sort().slice(-30);
    const docs = await Promise.all(names.map((p) => getJ(p).then((j) => (j ? { day: p.split('/').pop().replace('.json', ''), at: j.at, metrics: j.metrics } : null))));
    return docs.filter(Boolean);
  } catch (e) { return []; }
}

const body = (req) => { let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = null; } } return b || {}; };
module.exports = require('./_audit').wrap(async (req, res) => {
  if (!E.DASHBOARD_PASSWORD) return L.notConfigured(res);
  await L.prime();
  const login = L.tenantOf(req);
  if (!login) return L.send(res, 401, { error: 'Sign in required' });
  const q = req.query || {};
  const admin = login.kind === 'main';
  const canEdit = (d) => admin || (login.kind === 'client' && login.domains[0] === d) || (login.kind === 'group' && L.inGroup(d) && L.domainAllowed(login, d));
  try {
    if (req.method === 'POST') {
      const b = body(req); const d = L.rootOf(b.domain);
      if (!d || !L.domainAllowed(login, d)) return L.send(res, 403, { error: 'This login does not have access to that property.' });
      if (!canEdit(d)) return L.send(res, 403, { error: 'Only the master dashboard, the Partner Group login (for its sites) or this website’s own client login can change its Clarity token.' });
      if (q.settoken) { await setToken(d, b.token); return L.send(res, 200, { ok: true, domain: d, message: 'Clarity token saved for ' + d + '. It is stored encrypted and never shown again.' + (E[envName(d)] ? ' Note: ' + envName(d) + ' is set in Vercel and takes priority.' : '') }); }
      if (q.deltoken) return L.send(res, 200, { ok: true, removed: await delToken(d) });
      return L.send(res, 400, { error: 'Unknown request' });
    }
    if (req.method !== 'GET') return L.send(res, 405, { error: 'Use GET or POST' });
    if (q.sites) { // coverage table: Partner Group sites (group and master logins; a client login sees its own site), no Clarity requests
      const list = (login.kind === 'group' || login.kind === 'client' ? login.domains : L.MAIN_DOMAINS.map((x) => x[0])).filter((x) => L.domainAllowed(login, x));
      const map = await envMap(admin || login.kind === 'group');
      const rows = [];
      for (const s of list) {
        const t = await tokenFor(s, false);
        const qn = await qInfo(s);
        rows.push({ domain: s, token: t ? t.source : null, name: t && t.source === 'env' ? t.name : null, detected: !!(t && t.detected), shared: !!(t && t.projectDomains && t.projectDomains.length > 1), quota: qn, canEdit: canEdit(s) });
      }
      const errors = admin ? undefined : envTokens().map((x) => map[hashTok(x.token)]).filter((m) => m && m.error).map((m) => m.error);
      return L.send(res, 200, { group: login.kind === 'client' ? 'Your site' : 'Partner Group', login: login.kind, sites: rows, tokenErrors: errors, envKeyHint: 'CLARITY_TOKEN_<DOMAIN>' });
    }
    const d = L.rootOf(q.domain || req.headers['x-seoos-property'] || (login.domains.length === 1 ? login.domains[0] : ''));
    if (!d || !L.domainAllowed(login, d)) return L.send(res, 403, { error: 'Choose one of this login’s properties first.', code: 'clarity_no_property' });
    const tok = await tokenFor(d, admin || login.kind === 'group');
    if (q.status) {
      const ids = [];
      const b = blob();
      if (b) { try { const l = await b.list({ prefix: 'clarity/' + d + '/cache/', limit: 100 }); (l.blobs || []).forEach((x) => ids.push({ id: x.pathname.split('/').pop().replace('.json', ''), at: x.uploadedAt })); } catch (e) { /* none */ } }
      const vt = admin ? await envMap(false).then((m) => envTokens().map((x) => { const e = m[hashTok(x.token)] || {}; return { name: x.name, domain: x.name === 'CLARITY_API_TOKEN' && L.rootOf(E.CLARITY_DOMAIN) ? L.rootOf(E.CLARITY_DOMAIN) : (e.domains ? e.domains.map((y) => y.domain).join(', ') : e.domain) || null, share: e.share || null, error: e.error || null, checked: e.at || null }; })) : undefined;
      return L.send(res, 200, { domain: d, token: tok ? tok.source : null, tokenName: tok && tok.source === 'env' ? tok.name : null, clarityProject: tok ? projectIdOf(tok.token) : null, projectId: tok ? projectIdOf(tok.token) : null, detected: !!(tok && tok.detected), projectDomains: tok && tok.projectDomains && tok.projectDomains.length > 1 ? tok.projectDomains.filter((x) => L.domainAllowed(login, x)) : undefined, vercelTokens: vt, envName: envName(d), envSet: !!(tok && tok.source === 'env'), last4: tok && tok.source === 'saved' ? tok.last4 : null, updated: tok && tok.updated || null, canEdit: canEdit(d), storage: !!blob(), quota: await qInfo(d), cachedViews: ids, dimensions: DIMS, ttlHours: TTL / 3600e3 });
    }
    if (q.history) return L.send(res, 200, { domain: d, snapshots: await history(d) });
    if (!tok) return L.send(res, 400, { error: 'No Clarity token is set for ' + d + '. Add one in the Clarity panel, or set ' + envName(d) + ' in Vercel.', code: 'clarity_no_token', envName: envName(d) });
    const days = Number(q.days || 1);
    if (![1, 2, 3].includes(days)) return L.send(res, 400, { error: 'Clarity only returns the last 1, 2 or 3 days.' });
    const dims = String(q.dims || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (dims.length > 3 || dims.some((x) => !DIMS.includes(x)) || new Set(dims).size !== dims.length) return L.send(res, 400, { error: 'Use up to 3 different dimensions from: ' + DIMS.join(', ') + '.' });
    const out = await fetchView(d, tok, days, dims, q.fresh === '1');
    return L.send(res, out.status, out.body);
  } catch (e) { return L.send(res, e.status || 500, { error: e.message || 'Clarity request failed.' }); }
});
module.exports.normalise = normalise;
module.exports.cleanRow = cleanRow;
module.exports.envName = envName;
module.exports.domainFromMetrics = domainFromMetrics;
module.exports.projectIdOf = projectIdOf;
