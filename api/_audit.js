// API tracker (added 2026-10-27): every sign-in and every outbound Semrush, GA4, Search Console and PageSpeed call,
// with date and time, dashboard, IP address and location (Vercel's IP geolocation headers; no third-party lookup).
//   - Calls are captured once, centrally: a global fetch wrapper classifies the URL; the request context (which login,
//     IP, location) comes from the AsyncLocalStorage context that wrap() opens for each request (semrush.js,
//     session.js, google/data.js, google/properties.js), so no call site needs changing.
//   - Never stored: API keys, tokens, full URLs or response bodies. Only the report / endpoint name, property, status
//     and duration.
//   - Storage: one private Blob file per UTC day (audit/YYYY-MM-DD.json), merged with ETags. Entries are buffered per
//     server instance and written every AUDIT_FLUSH_SECONDS (default 300) or every 150 entries, to keep Blob operations
//     low. Days older than AUDIT_RETENTION_DAYS (default 90) are deleted. At most 20,000 entries are kept per day.
//   - Reading: each dashboard sees only its own entries; the master dashboard sees every dashboard and failed sign-ins.
//   - The log is never sent to an AI model.
const { AsyncLocalStorage } = require('async_hooks');
const E = process.env;
const ctx = new AsyncLocalStorage();
const DAY_CAP = 20000;
const FLUSH_N = 150;
const flushEvery = () => { const v = E.AUDIT_FLUSH_SECONDS; return (v != null && v !== '' && Number.isFinite(+v) ? +v : 300) * 1000; };
const retention = () => { const v = +E.AUDIT_RETENTION_DAYS; return Number.isFinite(v) && v >= 1 ? Math.min(v, 400) : 90; };
const PATH = (d) => 'audit/' + d + '.json';
const dayOf = (iso) => String(iso).slice(0, 10);

const tenantKey = (t) => (!t ? 'anon' : t.kind === 'client' ? 'client:' + t.domains[0] : t.kind === 'group' ? 'group:' + t.id : 'master');
const who = (t) => (!t ? '' : t.kind === 'main' ? 'Master dashboard' : t.kind === 'group' ? 'Client group' : 'Client · ' + t.domains[0]);

/* ---------- request facts: IP and location (Vercel headers) ---------- */
function dec(v) { try { return decodeURIComponent(String(v || '')); } catch (e) { return String(v || ''); } }
function reqInfo(req) {
  const h = (req && req.headers) || {};
  const ip = String(h['x-forwarded-for'] || h['x-real-ip'] || (req && req.socket && req.socket.remoteAddress) || '').split(',')[0].trim().slice(0, 64);
  const ua = String(h['user-agent'] || '');
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : ua ? 'Other' : '';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return {
    ip,
    city: dec(h['x-vercel-ip-city']).slice(0, 80),
    region: dec(h['x-vercel-ip-country-region']).slice(0, 40),
    country: String(h['x-vercel-ip-country'] || '').slice(0, 4),
    dev: [browser, os].filter(Boolean).join(' / '),
    view: String(h['x-seoos-property'] || '').toLowerCase().replace(/[^a-z0-9.-]/g, '').slice(0, 120),
  };
}
/** Wrap a handler so the calls it makes can be attributed to its request (AsyncLocalStorage.run: one context per
    request, nothing leaks between concurrent requests). */
const wrap = (fn) => (req, res) => { patch(); return ctx.run({ req }, () => fn(req, res)); };
/** This request's login, IP and location (resolved on the first tracked call; the login comes from the session
    cookie, already checked by the handler). */
function current() {
  const s = ctx.getStore(); if (!s) return null;
  if (s.t === undefined) {
    try { const t = require('./_lib').tenantOf(s.req); if (t) Object.assign(s, reqInfo(s.req), { t: tenantKey(t), who: who(t) }); else s.t = null; } catch (e) { s.t = null; }
  }
  return s.t ? s : null;
}

/* ---------- which API a URL belongs to (never the URL itself: Semrush keys travel in the query string) ---------- */
function classify(url, opts) {
  let u; try { u = new URL(String(url)); } catch (e) { return null; }
  const h = u.hostname, p = u.pathname;
  if (h === 'api.semrush.com') {
    const type = u.searchParams.get('type') || '';
    const target = u.searchParams.get('domain') || u.searchParams.get('target') || u.searchParams.get('targets') || '';
    return { src: 'Semrush', op: (p.includes('/analytics/v1') ? 'backlinks ' : '') + (type || 'report'), prop: target.split(',')[0] };
  }
  if (h === 'mcp.semrush.com') {
    let op = 'mcp', prop = '';
    try { const b = JSON.parse(String(opts && opts.body || '{}')); const a = (b.params && b.params.arguments) || {}; op = a.report || (b.params && b.params.name) || b.method || op; const pr = a.params || {}; prop = pr.domain || pr.target || pr.url || (pr.project_id != null ? 'project ' + pr.project_id : ''); } catch (e) { /* keep defaults */ }
    if (op === 'tools/list' || op === 'initialize' || op === 'notifications/initialized') return null; // protocol handshake, not a report
    return { src: 'Semrush', op: String(op), prop: String(prop) };
  }
  if (h === 'analyticsdata.googleapis.com') { const m = p.match(/(properties\/\d+):(\w+)/); return { src: 'GA4', op: m ? m[2] : 'data', prop: m ? m[1] : '' }; }
  if (h === 'analyticsadmin.googleapis.com') { const m = p.match(/properties\/\d+/); return { src: 'GA4', op: /dataStreams/.test(p) ? 'dataStreams' : /accountSummaries/.test(p) ? 'accountSummaries' : 'admin', prop: m ? m[0] : '' }; }
  if (h === 'searchconsole.googleapis.com' && /urlInspection/.test(p)) {
    let prop = ''; try { prop = JSON.parse(String(opts && opts.body || '{}')).siteUrl || ''; } catch (e) { /* none */ }
    return { src: 'GSC', op: 'urlInspection', prop };
  }
  if (h === 'www.googleapis.com' && /^\/webmasters\//.test(p)) {
    const m = p.match(/\/sites\/([^/]+)(\/(\w+))?/);
    return { src: 'GSC', op: m ? (m[3] || 'site') : (/\/sites$/.test(p) ? 'sites list' : 'api'), prop: m ? dec(m[1]) : '' };
  }
  if (h === 'searchconsole.googleapis.com') return { src: 'GSC', op: p.split('/').filter(Boolean).pop() || 'api', prop: '' };
  if (h === 'www.clarity.ms' && /^\/export-data\//.test(p)) { const ds = ['dimension1', 'dimension2', 'dimension3'].map((k) => u.searchParams.get(k)).filter(Boolean); return { src: 'Clarity', op: (u.searchParams.get('numOfDays') || '1') + 'd ' + (ds.join('+') || 'overview'), prop: '' }; }
  if (h === 'www.googleapis.com' && /^\/pagespeedonline\//.test(p)) { let prop = ''; try { prop = new URL(u.searchParams.get('url') || '').hostname; } catch (e) { /* none */ } return { src: 'PageSpeed', op: u.searchParams.get('strategy') || 'run', prop }; }
  return null;
}
let patched = false;
function patch() {
  if (patched || typeof global.fetch !== 'function') return; patched = true;
  const orig = global.fetch;
  global.fetch = async function (url, opts) {
    const c = current();
    const k = c ? classify(typeof url === 'string' ? url : url && url.url, opts) : null;
    if (!k) return orig.apply(this, arguments);
    const t0 = Date.now();
    try {
      const r = await orig.apply(this, arguments);
      add(c, Object.assign(k, { status: r.status, ms: Date.now() - t0 }));
      return r;
    } catch (e) {
      add(c, Object.assign(k, { status: e && e.name === 'AbortError' ? 'timeout' : 'error', ms: Date.now() - t0 }));
      throw e;
    }
  };
}

/* ---------- buffer → Blob ---------- */
const B = { rows: [], first: 0, flushing: null, swept: 0 };
function add(c, e) {
  B.rows.push({ at: new Date().toISOString(), t: c.t, who: c.who, src: e.src, op: String(e.op || '').slice(0, 60), prop: String(e.prop || c.view || '').slice(0, 160), view: c.view || '', status: e.status, ms: e.ms, ip: c.ip, city: c.city, region: c.region, country: c.country, dev: c.dev });
  if (!B.first) B.first = Date.now();
  if (B.rows.length > 5000) B.rows.splice(0, B.rows.length - 5000);
  maybeFlush();
}
/** Sign-in attempts (login.js): t = the login that opened, or null for a wrong password (master-only entry). */
function signIn(req, t, ok) {
  try {
    const i = reqInfo(req);
    add(Object.assign(i, { t: ok && t ? tenantKey(t) : 'failed', who: ok && t ? who(t) : 'Unknown (wrong password)' }), { src: 'Sign-in', op: ok ? 'success' : 'failed', prop: '', status: ok ? 200 : 401, ms: 0 });
  } catch (e) { /* never break sign-in */ }
}
let blobLib = null;
const blob = () => { if (!E.BLOB_READ_WRITE_TOKEN) return null; try { return (blobLib = blobLib || require('@vercel/blob')); } catch (e) { return null; } };
async function bget(path) {
  const b = blob(); if (!b) return null;
  try {
    const r = await b.get(path, { access: 'private', useCache: false });
    return r && r.statusCode === 200 && r.stream ? { text: await new Response(r.stream).text(), etag: r.blob ? r.blob.etag : r.etag } : null;
  } catch (e) { return null; }
}
function maybeFlush() {
  if (B.flushing || !B.rows.length) return;
  if (B.rows.length < FLUSH_N && Date.now() - B.first < flushEvery()) return;
  const p = flush();
  // keep the instance alive until the write finishes when the platform offers waitUntil (Vercel Functions)
  try { const rc = globalThis[Symbol.for('@vercel/request-context')]; const w = rc && rc.get && rc.get(); if (w && typeof w.waitUntil === 'function') w.waitUntil(p); } catch (e) { /* not on Vercel */ }
}
function flush() {
  if (B.flushing) return B.flushing;
  B.flushing = (async () => {
    const b = blob(); if (!b || !B.rows.length) return;
    const rows = B.rows; B.rows = []; B.first = 0;
    const byDay = {}; rows.forEach((r) => { (byDay[dayOf(r.at)] = byDay[dayOf(r.at)] || []).push(r); });
    const left = [];
    for (const [d, list] of Object.entries(byDay)) {
      let done = false;
      for (let i = 0; i < 4 && !done; i++) {
        const cur = await bget(PATH(d));
        let base = null; try { base = cur && cur.text ? JSON.parse(cur.text) : null; } catch (e) { base = null; }
        const entries = (base && Array.isArray(base.entries) ? base.entries : []).concat(list);
        const dropped = ((base && base.dropped) || 0) + Math.max(0, entries.length - DAY_CAP);
        try {
          await b.put(PATH(d), JSON.stringify({ day: d, entries: entries.slice(-DAY_CAP), dropped, updated: new Date().toISOString() }), Object.assign({ access: 'private', addRandomSuffix: false, contentType: 'application/json', cacheControlMaxAge: 60 }, cur && cur.etag ? { ifMatch: cur.etag, allowOverwrite: true } : { allowOverwrite: false }));
          done = true;
        } catch (e) { if (!/precondition|already exists|exists/i.test(String(e && (e.name + ' ' + e.message)))) break; }
      }
      if (!done) left.push(...list);
    }
    if (left.length) { B.rows = left.concat(B.rows); B.first = B.first || Date.now(); }
    await sweep();
  })().catch(() => {}).finally(() => { B.flushing = null; });
  return B.flushing;
}
/** Delete day files past the retention period (at most once a day per instance). */
async function sweep() {
  if (Date.now() - B.swept < 24 * 3600 * 1000) return; B.swept = Date.now();
  const b = blob(); if (!b || typeof b.list !== 'function') return;
  const cut = new Date(Date.now() - retention() * 864e5).toISOString().slice(0, 10);
  try {
    const r = await b.list({ prefix: 'audit/', limit: 1000 });
    const old = (r.blobs || []).filter((x) => { const m = String(x.pathname).match(/audit\/(\d{4}-\d{2}-\d{2})\.json$/); return m && m[1] < cut; }).map((x) => x.url);
    if (old.length) await b.del(old);
  } catch (e) { /* try again tomorrow */ }
}

/* ---------- reading (GET /api/session?audit=1) ---------- */
const MAX_ROWS = 10000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
async function read(t, q) {
  const today = new Date().toISOString().slice(0, 10);
  let to = DATE.test(q.to || '') ? q.to : today; let from = DATE.test(q.from || '') ? q.from : new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10);
  if (to > today) to = today; if (from > to) from = to;
  const minFrom = new Date(Date.now() - retention() * 864e5).toISOString().slice(0, 10); if (from < minFrom) from = minFrom;
  const days = []; for (let d = new Date(to + 'T00:00:00Z'); d.toISOString().slice(0, 10) >= from && days.length < 92; d = new Date(d.getTime() - 864e5)) days.push(d.toISOString().slice(0, 10));
  await flush();
  const admin = t.kind === 'main';
  const mine = tenantKey(t);
  const dash = admin && q.dash ? String(q.dash) : null;
  const src = q.src ? String(q.src) : null;
  const all = []; let dropped = 0;
  const files = await Promise.all(days.map((d) => bget(PATH(d))));
  files.forEach((f) => { if (!f || !f.text) return; try { const j = JSON.parse(f.text); dropped += j.dropped || 0; (j.entries || []).forEach((e) => all.push(e)); } catch (e) { /* skip a broken day */ } });
  B.rows.forEach((e) => { if (dayOf(e.at) >= from && dayOf(e.at) <= to) all.push(e); });
  const seen = new Set();
  const rows = all.filter((e) => {
    if (!admin && e.t !== mine) return false;
    if (dash && e.t !== dash) return false;
    if (src && e.src !== src) return false;
    const k = e.at + '|' + e.t + '|' + e.src + '|' + e.op + '|' + e.prop + '|' + e.ip; if (seen.has(k)) return false; seen.add(k); return true;
  }).sort((a, b) => (a.at < b.at ? 1 : -1));
  const dashboards = admin ? [...new Set(all.map((e) => e.t))].sort().map((k) => ({ key: k, name: (all.find((e) => e.t === k) || {}).who || k })) : [{ key: mine, name: who(t) }];
  const totals = {}; rows.forEach((e) => { totals[e.src] = (totals[e.src] || 0) + 1; });
  return { from, to, retentionDays: retention(), admin, total: rows.length, truncated: rows.length > MAX_ROWS, droppedOverCap: admin ? dropped : undefined, totals, dashboards, rows: rows.slice(0, MAX_ROWS).map((e) => (admin ? e : Object.assign({}, e, { who: undefined }))) };
}

module.exports = { wrap, signIn, read, flush, classify, reqInfo, tenantKey, _B: B };
