// Report executor (added 2026-10-30). POST /api/google/data {kind:'report', rid?, today, spec}
// 1. validates the spec again on the server (api/_rcore.js), 2. checks the GA4 property and Search Console site belong
// to the login AND to the website in the spec, 3. builds the queries with the controlled builders in _rcore.js,
// 4. runs them (GA4 batchRunReports with per-request fallback, pagination, Search Console with startRow paging),
// 5. maps every response by its headers into the canonical dataset, 6. checks the executed queries against the spec.
// Cache: per warm instance, 10 minutes, keyed by hashed Google identity + login + source + property + exact request
// body + mapping version, so nothing is shared between logins, clients, properties or report settings.
// Diagnostics: a request id and, per query, its tag, purpose, periods, request body, status, rows, cache hit and time.
// One sanitized log line per report (no tokens, keys or cookies; property ids and dates only).
// r7: Search Console rows are never dropped to fit the 4.5 MB response limit. Large tables are sent in chunks (stable
// order, byte budget, fingerprint); the client asks for the rest with {cursor}. Table metadata separates the
// application's own limits (row cap, failed page) from Search Console's reporting limits.
// purpose 'agent' (assistant data tools, added r5): the same spec, plan, queries and mapping as a report; the
// evidence for the model (totals, rankings, completeness) is computed on the complete result before anything is cut.
const crypto = require('crypto');
const G = require('./_google');
const L = require('./_lib');
const RC = require('./_rcore');

const TTL = 10 * 60 * 1000, MAX = 300;
const CACHE = new Map();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const cGet = (k) => { const v = CACHE.get(k); if (v && v.exp > Date.now()) return v.val; CACHE.delete(k); return null; };
const cSet = (k, val) => { if (CACHE.size >= MAX) CACHE.delete(CACHE.keys().next().value); CACHE.set(k, { val, exp: Date.now() + TTL }); };
const bad = (m, code, extra) => Object.assign(new Error(m), { status: 400, code }, extra || {});
const tenantKey = (t) => (!t ? 'anon' : t.kind === 'client' ? 'client:' + t.domains[0] : t.kind === 'group' ? 'group:' + t.id : 'master');
const GA4_PAGE_CAP = 50000, GSC_ROW_CAP = 100000, BD_KEEP = 2000;
/* r7: Search Console rows are never dropped to fit the response. Large tables are sent in chunks (a byte budget per
   response); the client asks for the rest with {cursor}. config is mutable for tests. */
const config = { chunkBytes: 2800000, rowCap: GSC_ROW_CAP, pageLimit: 0 };

async function ga4Streams(at, id) {
  const j = await G.gapi(at, G.URLS.admin + '/' + id + '/dataStreams?pageSize=20');
  return (j.dataStreams || []).map((s) => s.webStreamData && RC.rootOf(s.webStreamData.defaultUri)).filter(Boolean);
}
const sameSite = (a, b) => !!a && !!b && (a === b || a.endsWith('.' + b) || b.endsWith('.' + a));

async function run(b, at, tok, login, deps) {
  const gapi = (deps && deps.gapi) || G.gapi;
  const guard = (deps && deps.guard) || G.guard;
  const t0 = Date.now();
  const rid = typeof b.rid === 'string' && /^[A-Za-z0-9_-]{6,48}$/.test(b.rid) ? b.rid : 'r' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
  const today = /^\d{4}-\d{2}-\d{2}$/.test(String(b.today || '')) ? b.today : null;
  const v = RC.validateSpec(b.spec, { today });
  if (!v.ok) throw bad('The report request is not valid: ' + v.errors.join(' '), 'spec_invalid', { errors: v.errors });
  const spec = v.spec;
  if (!L.domainAllowed(login, spec.site.domain)) throw Object.assign(new Error('This login does not have access to ' + spec.site.domain + '.'), { status: 403, code: 'not_your_property' });
  // property mapping: the ids must belong to this login AND to the website named in the spec
  const mapping = { ga4: null, gsc: null };
  // GA4 is checked only when the request needs GA4 (a Search Console-only report never depends on the GA4 link)
  if (!RC.needsGa4(spec)) spec.ids.ga4 = null;
  if (spec.ids.ga4) {
    await guard(login, at, { id: spec.ids.ga4 });
    let doms = null; try { doms = deps && deps.streams ? await deps.streams(spec.ids.ga4) : await ga4Streams(at, spec.ids.ga4); } catch (e) { doms = null; }
    mapping.ga4 = { property: spec.ids.ga4, streams: doms, verified: !!(doms && doms.some((d) => sameSite(d, spec.site.domain))) };
    if (doms && doms.length && !mapping.ga4.verified) throw Object.assign(new Error('GA4 property ' + spec.ids.ga4 + ' tracks ' + doms.join(', ') + ', not ' + spec.site.domain + '. Fix the GA4 link for this website; nothing was reported.'), { status: 409, code: 'mapping_mismatch' });
  }
  if (spec.ids.gsc) {
    await guard(login, at, { id: spec.ids.gsc });
    mapping.gsc = { site: spec.ids.gsc, verified: sameSite(RC.rootOf(spec.ids.gsc), spec.site.domain) };
    if (!mapping.gsc.verified) throw Object.assign(new Error('Search Console property ' + spec.ids.gsc + ' is not ' + spec.site.domain + '.'), { status: 409, code: 'mapping_mismatch' });
  }
  const P = RC.plan(spec);
  const planIssues = RC.checkPlan(spec, P);
  if (planIssues.length) throw Object.assign(new Error('Internal check failed: ' + planIssues.join(' ')), { status: 500, code: 'plan_mismatch' });
  // a continuation ({cursor}) re-runs only the Search Console queries of the tables still being transferred
  const cursor = b.cursor && typeof b.cursor === 'object' && !Array.isArray(b.cursor) ? b.cursor : null;
  if (cursor) { const TK = { GQ: 'query', GP: 'page', GQP: 'queryPage', GDP: 'datePage', GX: 'custom' }; P.ga4 = []; P.gsc = P.gsc.filter((q) => { const [kind, pid] = q.tag.split(':'); return TK[kind] && Object.prototype.hasOwnProperty.call(cursor, TK[kind] + '.' + pid); }); }
  const who = sha('g:' + ((tok && tok.email) || '') + '|' + tenantKey(login)).slice(0, 24);
  const diag = []; const results = {};
  const keyOf = (source, property, body) => sha(RC.cacheKeyParts({ who, login: tenantKey(login), source, property, body }));

  // GA4: batches of 5; a failed batch is retried request by request so one bad query does not hide the others
  if (P.ga4.length) {
    const url = (m) => G.URLS.data + '/' + spec.ids.ga4 + ':' + m;
    const todo = [];
    P.ga4.forEach((q) => { const k = keyOf('ga4', spec.ids.ga4, q.body); const hit = b.fresh ? null : cGet(k); const d = { tag: q.tag, source: 'GA4', purpose: q.purpose, periods: q.periods, request: RC.sanitize(q.body), cache: hit ? 'hit' : 'miss' }; diag.push(d); if (hit) { results[q.tag] = hit; d.status = 'ok'; d.rows = (hit.resp.rows || []).length + (hit.pages || []).reduce((a, p) => a + (p.rows || []).length, 0); d.rowCount = hit.resp.rowCount || d.rows; d.ms = 0; } else todo.push({ q, k, d }); });
    const batches = []; for (let i = 0; i < todo.length; i += 5) batches.push(todo.slice(i, i + 5));
    await Promise.all(batches.map(async (bt) => {
      const s = Date.now();
      let reports = null;
      try { const j = await gapi(at, url('batchRunReports'), { requests: bt.map((x) => x.q.body) }); reports = j.reports || []; } catch (e) { reports = null; }
      await Promise.all(bt.map(async (x, i) => {
        let resp = reports ? reports[i] : null, err = null;
        const body = deps && deps.pageLimit && x.q.paginate ? Object.assign({}, x.q.body, { limit: deps.pageLimit }) : x.q.body;
        if (body !== x.q.body) resp = null;
        if (!resp) { try { resp = await gapi(at, url('runReport'), body); } catch (e) { err = e.message; } }
        if (!resp) { results[x.q.tag] = { ok: false, error: err || 'GA4 returned no report' }; Object.assign(x.d, { status: 'error', error: err, ms: Date.now() - s }); return; }
        const pages = [];
        if (x.q.paginate) {
          let got = (resp.rows || []).length; const total = Number(resp.rowCount) || got;
          while (got < total && got < GA4_PAGE_CAP && (resp.rows || []).length === body.limit) {
            try { const pg = await gapi(at, url('runReport'), Object.assign({}, body, { offset: got })); pages.push(pg); const n = (pg.rows || []).length; if (!n) break; got += n; } catch (e) { x.d.pageError = e.message; break; }
          }
          x.d.complete = got >= total;
        }
        const val = { ok: true, resp, pages }; results[x.q.tag] = val; cSet(x.k, val);
        Object.assign(x.d, { status: 'ok', rows: (resp.rows || []).length + pages.reduce((a, p) => a + (p.rows || []).length, 0), rowCount: Number(resp.rowCount) || (resp.rows || []).length, pages: pages.length + 1, ms: Date.now() - s, metadata: resp.metadata ? { thresholded: !!resp.metadata.subjectToThresholding, otherRow: !!resp.metadata.dataLossFromOtherRow, sampled: !!(resp.metadata.samplingMetadatas && resp.metadata.samplingMetadatas.length), timeZone: resp.metadata.timeZone || null } : null });
      }));
    }));
  }
  // Search Console
  const rowCap = Math.max(1000, Number((deps && deps.rowCap) || config.rowCap) || GSC_ROW_CAP);
  if (P.gsc.length) {
    const url = G.URLS.gsc + '/sites/' + encodeURIComponent(spec.ids.gsc) + '/searchAnalytics/query';
    await Promise.all(P.gsc.map(async (q) => {
      const k = keyOf('gsc', spec.ids.gsc, q.body); const hit = b.fresh ? null : cGet(k);
      const d = { tag: q.tag, source: 'Search Console', purpose: q.purpose, periods: q.periods, request: RC.sanitize(q.body), cache: hit ? 'hit' : 'miss' }; diag.push(d);
      if (hit) { results[q.tag] = hit; Object.assign(d, { status: 'ok', rows: (hit.resp.rows || []).length + (hit.pages || []).reduce((a, p) => a + (p.rows || []).length, 0), ms: 0 }); return; }
      const s = Date.now();
      try {
        const pl = (deps && deps.pageLimit) || config.pageLimit; const body = pl && q.paginate ? Object.assign({}, q.body, { rowLimit: pl }) : q.body;
        const resp = await gapi(at, url, body); const pages = []; let complete = (resp.rows || []).length < body.rowLimit; let capped = false;
        if (q.paginate === 'all') {
          let got = (resp.rows || []).length; let last = got;
          while (last === body.rowLimit && got < rowCap) { try { const pg = await gapi(at, url, Object.assign({}, body, { startRow: got })); pages.push(pg); last = (pg.rows || []).length; got += last; } catch (e) { d.pageError = e.message; break; } }
          capped = last === body.rowLimit && got >= rowCap && !d.pageError;
          complete = last < body.rowLimit && !d.pageError;
        } else if (q.paginate && (resp.rows || []).length === body.rowLimit) { try { const pg = await gapi(at, url, Object.assign({}, body, { startRow: body.rowLimit })); pages.push(pg); complete = (pg.rows || []).length < body.rowLimit; capped = !complete; } catch (e) { d.pageError = e.message; } }
        else if (!q.paginate && (resp.rows || []).length === body.rowLimit && body.rowLimit > 1) capped = true;
        // complete = the app retrieved every row the API offered (it never means Search Console itself is exhaustive)
        const val = { ok: true, resp, pages, complete, capped, pageError: d.pageError || null }; if (!d.pageError) cSet(k, val); results[q.tag] = val; d.complete = complete; d.capped = capped;
        Object.assign(d, { status: 'ok', rows: (resp.rows || []).length + pages.reduce((a, p) => a + (p.rows || []).length, 0), pages: pages.length + 1, ms: Date.now() - s });
      } catch (e) { results[q.tag] = { ok: false, error: e.message }; Object.assign(d, { status: 'error', error: e.message, ms: Date.now() - s }); }
    }));
  }
  const ds = RC.assemble(spec, P, results, { rid, fetchedAt: new Date().toISOString() });
  const evidence = b.purpose === 'agent' ? RC.evidence(spec, ds, b.evidenceOpts || {}) : null;
  trim(ds, spec);
  const chunks = chunk(ds, cursor, Number((deps && deps.chunkBytes) || config.chunkBytes) || config.chunkBytes);
  if (cursor) return { rid, continuation: true, mappingVersion: RC.MAPPING_VERSION, tables: chunks, ms: Date.now() - t0 };
  diag.sort((a, c) => (a.tag < c.tag ? -1 : 1));
  try {
    console.log(JSON.stringify({ evt: 'report', rid, login: tenantKey(login), site: spec.site.domain, ga4: spec.ids.ga4, gsc: spec.ids.gsc, periods: P.periods.map((p) => p.id + ':' + p.start + '..' + p.end), channels: spec.channels, events: spec.events.map((e) => e.name), metrics: spec.metrics, breakdowns: spec.breakdowns, sections: spec.sections, v: RC.MAPPING_VERSION, ms: Date.now() - t0, queries: diag.map((d) => d.tag + ':' + d.status + ':' + (d.rows == null ? '-' : d.rows) + ':' + d.cache) }));
  } catch (e) { /* logging is best effort */ }
  if (evidence) return { rid, mappingVersion: RC.MAPPING_VERSION, spec, warnings: v.warnings, mapping, evidence, diagnostics: diag.map((d) => ({ tag: d.tag, source: d.source, status: d.status, rows: d.rows, rowCount: d.rowCount, complete: d.complete, cache: d.cache, error: d.error })), ms: Date.now() - t0, retrievedAt: new Date().toISOString() };
  return {
    rid, mappingVersion: RC.MAPPING_VERSION, spec, warnings: v.warnings, mapping,
    plan: { periods: P.periods, ga4: P.ga4.map((q) => ({ tag: q.tag, purpose: q.purpose, periods: q.periods, scope: q.scope, request: RC.sanitize(q.body) })), gsc: P.gsc.map((q) => ({ tag: q.tag, purpose: q.purpose, periods: q.periods, request: RC.sanitize(q.body) })) },
    planIssues, dataset: ds, diagnostics: diag, ms: Date.now() - t0, retrievedAt: new Date().toISOString(),
  };
}
/** GA4 breakdowns keep the top rows by sessions (plus every row with a requested event); the cut is recorded. */
function trim(ds, spec) {
  if (ds.ga4) Object.keys(ds.ga4.breakdowns).forEach((d) => {
    const B = ds.ga4.breakdowns[d]; if (!B.rows || B.rows.length <= BD_KEEP) return;
    const evs = spec.events.map((e) => e.name);
    const keep = B.rows.slice().sort((a, b) => (b.cur.sessions || 0) - (a.cur.sessions || 0)).slice(0, BD_KEEP);
    const extra = B.rows.filter((r) => !keep.includes(r) && evs.some((n) => (r.cur.events[n] || 0) > 0 || (r.cmp && (r.cmp.events[n] || 0) > 0)));
    B.rowsReturned = B.rows.length; B.rows = keep.concat(extra); B.trimmed = true;
  });
}
/** Search Console tables in a stable order (impressions, clicks, then the dimension values) so chunks of separate
 *  responses join without gaps or repeats. Each table carries rowsTotal and a fingerprint (row count + sums) that the
 *  client compares across chunks; tables that do not fit the byte budget get nextFrom. Nothing is dropped. */
function tableKeys(ds) { const out = []; if (!ds.gsc) return out; ['query', 'page', 'queryPage', 'datePage', 'custom'].forEach((k) => Object.keys(ds.gsc.tables[k] || {}).sort().forEach((pid) => out.push(k + '.' + pid))); return out; }
function chunk(ds, cursor, budget) {
  const out = {}; if (!ds.gsc) return out;
  let left = budget;
  tableKeys(ds).forEach((key) => {
    const [k, pid] = key.split('.'); const t = ds.gsc.tables[k][pid]; if (!t || !Array.isArray(t.rows)) return;
    if (cursor && !(key in cursor)) { delete ds.gsc.tables[k][pid]; return; }
    const keyOf = (r) => ['query', 'page', 'date', 'country', 'device'].map((d) => (r[d] == null ? '' : r[d])).join('');
    const rows = t.rows.slice().sort((a, c) => (c.impressions || 0) - (a.impressions || 0) || (c.clicks || 0) - (a.clicks || 0) || (keyOf(a) < keyOf(c) ? -1 : keyOf(a) > keyOf(c) ? 1 : 0));
    const fp = rows.length + ':' + rows.reduce((a, r) => a + (r.clicks || 0), 0) + ':' + rows.reduce((a, r) => a + (r.impressions || 0), 0);
    const from = cursor ? Math.max(0, parseInt(cursor[key], 10) || 0) : 0;
    let to = from; let bytes = 0;
    while (to < rows.length) { const n = JSON.stringify(rows[to]).length + 1; if (to > from && bytes + n > left) break; bytes += n; to++; }
    left = Math.max(0, left - bytes);
    const part = { rows: rows.slice(from, to), from, nextFrom: to < rows.length ? to : null, rowsTotal: rows.length, fp };
    if (cursor) out[key] = part; else { Object.assign(t, part); }
  });
  return out;
}
module.exports = { run, config, _cache: CACHE, _chunk: chunk };
