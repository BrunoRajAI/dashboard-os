// Extra first-party data for the Google-first panels (added 2026-10-21). Called from google/data.js for these kinds,
// so the project stays within the Vercel Hobby limit of 12 serverless functions (files starting with _ are not functions).
//   kind "gscr":    Search Console searchAnalytics with chosen dimensions + optional filters
//                   {id, start, end, dims: [query|page|device|country|date|searchAppearance], filters?, rowLimit?}
//   kind "gscsm":   Search Console sitemaps list {id}
//   kind "gscinsp": Search Console URL Inspection for up to 10 URLs {id, urls}
//   kind "ga4r":    GA4 Data API report with whitelisted dimensions/metrics, optional channel and event filters
//                   {id, start, end, dims, metrics, channel?, events?, limit?}
//   kind "psi":     PageSpeed Insights (CrUX field data + Lighthouse lab score) for one URL {url, strategy}
//   kind "favicon": site icons for up to 40 domains {domains}, as data: URLs (the page's CSP blocks external images)
//   kind "pagecmp": SEO competitor analysis: fetches up to 6 public pages {urls, kw?} (the property's page and manually
//                   added competitor pages) and returns on-page facts: status, speed, title, meta, headings, words,
//                   schema types, links, images, keyword placement, plus robots.txt AI-crawler rules and llms.txt per site.
//                   Public http(s) hosts only: IP literals, localhost and private / reserved addresses are refused,
//                   every redirect hop is re-checked, bodies are capped at 2 MB. No Google access is used.
//   kind "semcmp":  Semrush overview, keyword (content) gap, weaker keywords and backlink gap vs competitors (see below).
//   kind "tsroute": TypeSafe (System One / Jev) routing for the dashboard assistant {question, items, kpis, history}:
//                   intent, the metric asked about, whether earlier messages matter, and which data sources are relevant,
//                   so the page can answer definitions locally and send Claude only the data it needs. Needs TYPESAFE_API_KEY.
//                   Only the question text and generic source / metric labels are sent (no figures, no account data).
// Every call uses the signed-in person's own read-only Google access (see _google.js).
const G = require('./_google');
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const bad = (m) => { const e = new Error(m); e.status = 400; return e; };
const SITE = /^(sc-domain:[a-z0-9.-]+|https?:\/\/\S+)$/i;
const GSC_DIMS = ['query', 'page', 'device', 'country', 'date', 'searchAppearance'];
const GSC_OPS = ['contains', 'equals', 'notContains', 'notEquals', 'includingRegex', 'excludingRegex'];
const GA4_DIMS = ['landingPage', 'pagePath', 'eventName', 'sessionSource', 'sessionMedium', 'sessionSourceMedium', 'deviceCategory', 'country', 'date', 'sessionDefaultChannelGroup'];
const GA4_METRICS = ['sessions', 'engagedSessions', 'keyEvents', 'totalRevenue', 'userEngagementDuration', 'newUsers', 'activeUsers', 'eventCount', 'screenPageViews'];
const CHANNELS = /^[A-Za-z][A-Za-z -]{1,40}$/;

function range(b) {
  if (!DATE.test(b.start) || !DATE.test(b.end) || b.start > b.end) throw bad('Expected start and end as YYYY-MM-DD');
  if ((Date.parse(b.end) - Date.parse(b.start)) / 864e5 > 550) throw bad('Date range is limited to 550 days');
}
function site(b) {
  const s = String(b.id || '');
  if (!SITE.test(s) || s.length > 300) throw bad('Search Console property must be sc-domain:example.com or a URL prefix');
  return s;
}
function ga4id(b) {
  if (!/^properties\/\d+$/.test(String(b.id))) throw bad('GA4 property must look like properties/123456789');
  return String(b.id);
}
const pool = async (items, n, fn) => {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
};

const KINDS = ['gscr', 'gscsm', 'gscinsp', 'ga4r', 'psi', 'favicon', 'tsroute', 'pagecmp', 'semcmp', 'pagemeta'];
async function handle(b, at) {
  if (!b || typeof b !== 'object') throw bad('Expected a JSON body');
  const now = new Date().toISOString();

  if (b.kind === 'gscr') {
    range(b); const s = site(b);
    const dims = (Array.isArray(b.dims) ? b.dims : []).filter((d) => GSC_DIMS.includes(d)).slice(0, 3);
    if (!dims.length) throw bad('dims must include one of ' + GSC_DIMS.join(', '));
    const filters = (Array.isArray(b.filters) ? b.filters : []).slice(0, 3).map((f) => {
      if (!f || !GSC_DIMS.includes(f.dim) || f.dim === 'date' || !GSC_OPS.includes(f.op || 'contains') || typeof f.expr !== 'string' || f.expr.length > 200) throw bad('Invalid filter');
      return { dimension: f.dim, operator: f.op || 'contains', expression: f.expr };
    });
    const rowLimit = Math.max(1, Math.min(25000, +b.rowLimit || 5000));
    const body = { startDate: b.start, endDate: b.end, dimensions: dims, rowLimit, type: 'web' };
    if (filters.length) body.dimensionFilterGroups = [{ groupType: 'and', filters }];
    const j = await G.gapi(at, G.URLS.gsc + '/sites/' + encodeURIComponent(s) + '/searchAnalytics/query', body);
    const rows = (j.rows || []).map((r) => { const o = { clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }; dims.forEach((d, i) => (o[d] = r.keys[i])); return o; });
    return { rows, dims, cut: rows.length >= rowLimit, source: 'Search Console API (searchAnalytics, web)', retrievedAt: now };
  }

  if (b.kind === 'gscsm') {
    const s = site(b);
    const j = await G.gapi(at, G.URLS.gsc + '/sites/' + encodeURIComponent(s) + '/sitemaps');
    const rows = (j.sitemap || []).map((m) => ({
      path: m.path, type: m.type || '', isIndex: !!m.isSitemapsIndex, pending: !!m.isPending,
      lastSubmitted: m.lastSubmitted || null, lastDownloaded: m.lastDownloaded || null,
      errors: Number(m.errors || 0), warnings: Number(m.warnings || 0),
      submitted: (m.contents || []).reduce((a, c) => a + Number(c.submitted || 0), 0),
    }));
    return { rows, source: 'Search Console API (sitemaps)', retrievedAt: now };
  }

  if (b.kind === 'gscinsp') {
    const s = site(b);
    const urls = (Array.isArray(b.urls) ? b.urls : []).filter((u) => typeof u === 'string' && /^https?:\/\/\S+$/i.test(u) && u.length < 2000).slice(0, 10);
    if (!urls.length) throw bad('Expected urls: up to 10 absolute page URLs');
    const rows = await pool(urls, 4, async (u) => {
      try {
        const j = await G.gapi(at, 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', { inspectionUrl: u, siteUrl: s, languageCode: 'en-US' });
        const r = j.inspectionResult || {}; const ix = r.indexStatusResult || {}; const rr = r.richResultsResult || {}; const mu = r.mobileUsabilityResult || {};
        return {
          url: u, verdict: ix.verdict || null, coverage: ix.coverageState || null, indexing: ix.indexingState || null,
          robots: ix.robotsTxtState || null, fetch: ix.pageFetchState || null, lastCrawl: ix.lastCrawlTime || null, crawledAs: ix.crawledAs || null,
          googleCanonical: ix.googleCanonical || null, userCanonical: ix.userCanonical || null, sitemaps: ix.sitemap || [],
          rich: rr.verdict || null, richItems: (rr.detectedItems || []).map((d) => ({ type: d.richResultType, issues: (d.items || []).reduce((a, it) => a + (it.issues || []).length, 0) })),
          mobile: mu.verdict || null, link: r.inspectionResultLink || null,
        };
      } catch (e) { return { url: u, error: String(e.message || e).slice(0, 300) }; }
    });
    return { rows, source: 'Search Console URL Inspection API', retrievedAt: now, note: 'Google allows about 2,000 inspections per property per day.' };
  }

  if (b.kind === 'ga4r') {
    range(b); const id = ga4id(b);
    const dims = (Array.isArray(b.dims) ? b.dims : []).filter((d) => GA4_DIMS.includes(d)).slice(0, 3);
    const metrics = (Array.isArray(b.metrics) ? b.metrics : []).filter((m) => GA4_METRICS.includes(m)).slice(0, 8);
    if (!dims.length || !metrics.length) throw bad('dims and metrics are required (whitelisted names only)');
    const limit = Math.max(1, Math.min(10000, +b.limit || 1000));
    const body = { dateRanges: [{ startDate: b.start, endDate: b.end }], dimensions: dims.map((name) => ({ name })), metrics: metrics.map((name) => ({ name })), limit, orderBys: [{ metric: { metricName: metrics[0] }, desc: true }] };
    const and = [];
    if (b.channel) { if (!CHANNELS.test(String(b.channel))) throw bad('Invalid channel'); and.push({ filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { matchType: 'EXACT', value: String(b.channel) } } }); }
    if (Array.isArray(b.events) && b.events.length) {
      const ev = b.events.filter((e) => typeof e === 'string' && /^[A-Za-z0-9_ .:-]{1,60}$/.test(e)).slice(0, 25);
      if (ev.length) and.push({ filter: { fieldName: 'eventName', inListFilter: { values: ev } } });
    }
    if (and.length === 1) body.dimensionFilter = and[0]; else if (and.length > 1) body.dimensionFilter = { andGroup: { expressions: and } };
    const j = await G.gapi(at, G.URLS.data + '/' + id + ':runReport', body);
    const rows = (j.rows || []).map((r) => { const o = {}; dims.forEach((d, i) => (o[d] = r.dimensionValues[i].value)); metrics.forEach((m, i) => (o[m] = Number(r.metricValues[i].value))); return o; });
    return { rows, dims, metrics, cut: rows.length >= limit, source: 'GA4 Data API', filter: b.channel ? 'Session default channel group = ' + b.channel : 'All traffic', retrievedAt: now };
  }

  if (b.kind === 'psi') {
    const key = process.env.PAGESPEED_API_KEY;
    if (!key) { const e = new Error('Page speed is not set up: add PAGESPEED_API_KEY in Vercel → Settings → Environment Variables, then redeploy.'); e.status = 503; throw e; }
    const url = String(b.url || '');
    if (!/^https?:\/\/\S+$/i.test(url) || url.length > 2000) throw bad('Expected an absolute page url');
    const strategy = b.strategy === 'desktop' ? 'desktop' : 'mobile';
    const q = new URLSearchParams({ url, strategy, category: 'performance', key });
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 55000);
    let r, j;
    try { r = await fetch('https://www.googleapis.com/pagespeedonline/v5/runPagespeed?' + q.toString(), { signal: ctrl.signal }); j = await r.json().catch(() => ({})); }
    catch (e) { const er = new Error(e.name === 'AbortError' ? 'PageSpeed timed out' : e.message); er.status = 504; throw er; } finally { clearTimeout(t); }
    if (!r.ok) { const e = new Error((j.error && j.error.message) || 'PageSpeed HTTP ' + r.status); e.status = 502; throw e; }
    const fld = (src) => { const m = (src && src.metrics) || {}; const p = (k) => (m[k] ? { p75: m[k].percentile, cat: m[k].category } : null); return src && src.metrics ? { overall: src.overall_category || null, lcp: p('LARGEST_CONTENTFUL_PAINT_MS'), inp: p('INTERACTION_TO_NEXT_PAINT'), cls: p('CUMULATIVE_LAYOUT_SHIFT_SCORE'), fcp: p('FIRST_CONTENTFUL_PAINT_MS'), ttfb: p('EXPERIMENTAL_TIME_TO_FIRST_BYTE') } : null; };
    const lh = j.lighthouseResult || {}; const a = lh.audits || {};
    return {
      url, strategy, source: 'PageSpeed Insights API (CrUX field data + Lighthouse lab test)', retrievedAt: now,
      field: fld(j.loadingExperience), origin: fld(j.originLoadingExperience),
      lab: { score: lh.categories && lh.categories.performance ? Math.round(lh.categories.performance.score * 100) : null, lcp: a['largest-contentful-paint'] ? a['largest-contentful-paint'].numericValue : null, cls: a['cumulative-layout-shift'] ? a['cumulative-layout-shift'].numericValue : null, tbt: a['total-blocking-time'] ? a['total-blocking-time'].numericValue : null },
    };
  }

  if (b.kind === 'favicon') {
    // Google's public favicon service; a 404 means the site has no icon, so the dashboard keeps its letter tile
    const doms = [...new Set((Array.isArray(b.domains) ? b.domains : []).map((d) => String(d || '').toLowerCase().trim()).filter((d) => /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?\.[a-z]{2,}$/.test(d)))].slice(0, 40);
    if (!doms.length) throw bad('Expected domains: up to 40 domain names');
    const rows = await pool(doms, 6, async (d) => {
      const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 8000);
      try {
        const r = await fetch('https://www.google.com/s2/favicons?domain=' + encodeURIComponent(d) + '&sz=64', { signal: ctrl.signal, redirect: 'follow' });
        const type = (r.headers.get('content-type') || '').split(';')[0].trim();
        if (!r.ok || !/^image\//.test(type)) return { domain: d, icon: null };
        const buf = Buffer.from(await r.arrayBuffer());
        if (!buf.length || buf.length > 100000) return { domain: d, icon: null };
        return { domain: d, icon: 'data:' + type + ';base64,' + buf.toString('base64') };
      } catch (e) { return { domain: d, icon: null }; } finally { clearTimeout(t); }
    });
    return { rows, source: 'Google favicon service', retrievedAt: now };
  }

  if (b.kind === 'tsroute') {
    const key = process.env.TYPESAFE_API_KEY;
    if (!key) { const e = new Error('TypeSafe is not set up: add TYPESAFE_API_KEY in Vercel → Settings → Environment Variables, then redeploy.'); e.status = 503; e.code = 'typesafe_not_configured'; throw e; }
    const question = String(b.question || '').trim().slice(0, 1000);
    if (!question) throw bad('Expected a question');
    const ID = /^[a-z0-9_]{1,40}$/;
    const items = (Array.isArray(b.items) ? b.items : []).filter((x) => x && ID.test(x.id)).slice(0, 40).map((x) => ({ id: x.id, label: String(x.label || x.id).slice(0, 200) }));
    const kpis = (Array.isArray(b.kpis) ? b.kpis : []).filter((k) => k && ID.test(k.key)).slice(0, 200).map((k) => ({ key: k.key, label: String(k.label || k.key).slice(0, 100) }));
    const state = { question, data_sources: items.map((x) => x.label), metrics: kpis.map((k) => k.label), earlier_messages_exist: !!b.history };
    const Q = {
      intent: { type: 'choice', instructions: 'What kind of request is `question`, asked in the assistant of an SEO and marketing analytics dashboard?', criteria: {
        metric_definition: "Only asks what a metric means, how it is calculated or why it matters; it does not ask about this site's own values, changes or causes",
        data_question: "Asks about this site's performance: values, trends, changes, causes, comparisons, opportunities or recommendations",
        other: 'Anything else, such as a writing task or a general marketing question' } },
    };
    if (kpis.length) Q.metric = { type: 'choice', instructions: 'Which metric listed in `metrics` is `question` mainly about?', criteria: Object.assign({}, ...kpis.map((k) => ({ [k.key]: k.label })), { none: 'None of the listed metrics, or several metrics equally' }) };
    if (b.history) Q.followup = { type: 'noul', instructions: 'Does `question` depend on earlier messages in the conversation to be understood, for example by referring to "that", "it", "those" or a previous answer?' };
    items.forEach((x, i) => { Q['src' + i] = { type: 'noul', instructions: 'Would an accurate answer to `question` need the data described in `data_sources[' + i + ']`?', criteria: { true: 'This data is needed or clearly useful for an accurate answer', false: 'This data is not relevant to the question' } }; });
    const body = JSON.stringify({ model: process.env.TYPESAFE_MODEL || 'jev-latest', state, questions: Q });
    let r, j;
    for (let attempt = 0; attempt < 2; attempt++) {
      const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 9000);
      try {
        r = await fetch('https://api.typesafe.ai/v1/systemone', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body, signal: ctrl.signal });
        j = await r.json().catch(() => ({}));
      } catch (e) { const er = new Error(e.name === 'AbortError' ? 'TypeSafe timed out' : 'TypeSafe: ' + e.message); er.status = 504; throw er; } finally { clearTimeout(t); }
      if ((r.status === 429 || r.status === 529) && attempt === 0) { await new Promise((ok) => setTimeout(ok, 600)); continue; }
      break;
    }
    if (!r.ok) { const e = new Error('TypeSafe HTTP ' + r.status + (j && j.detail ? ': ' + JSON.stringify(j.detail).slice(0, 300) : '')); e.status = 502; throw e; }
    const A = j.answers || {};
    const keep = {}; items.forEach((x, i) => { const a = A['src' + i]; keep[x.id] = a && typeof a.noul === 'number' ? a.noul : null; });
    const ch = (a) => (a && a.choice ? { choice: a.choice, confidence: typeof a.confidence === 'number' ? a.confidence : null } : null);
    return { intent: ch(A.intent), metric: ch(A.metric), followup: A.followup && typeof A.followup.noul === 'number' ? A.followup.noul : null, keep, usage: j.usage || null, model: j.model || null, source: 'TypeSafe System One API', retrievedAt: now };
  }

  if (b.kind === 'pagecmp') return pagecmp(b, now);
  if (b.kind === 'semcmp') return semcmp(b, now);
  if (b.kind === 'pagemeta') return pagemeta(b, now);

  throw bad('kind must be gscr, gscsm, gscinsp, ga4r, psi, favicon, tsroute, pagecmp, semcmp or pagemeta');
}
/* ---------- kind "pagecmp": SEO competitor page comparison ---------- */
const dnsP = require('dns').promises;
const net = require('net');
const UA = 'Mozilla/5.0 (compatible; SEO-OS/1.0; competitor page check by Dashboard OS)';
const HOST_OK = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b2] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b2 >= 64 && b2 <= 127) || (a === 169 && b2 === 254) || (a === 172 && b2 >= 16 && b2 <= 31)
      || (a === 192 && b2 === 168) || (a === 192 && b2 === 0) || (a === 198 && (b2 === 18 || b2 === 19)) || a >= 224;
  }
  const x = ip.toLowerCase();
  if (x.startsWith('::ffff:')) return privateIp(x.slice(7));
  return x === '::' || x === '::1' || /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || x.startsWith('ff') || x.startsWith('2001:db8');
}
async function safeUrl(raw) {
  let u; try { u = new URL(String(raw)); } catch (e) { throw bad('Not a valid URL: ' + String(raw).slice(0, 120)); }
  if (!/^https?:$/.test(u.protocol)) throw bad('Only http and https pages can be checked');
  if (u.username || u.password) throw bad('URLs with credentials are not allowed');
  if (u.port && !['80', '443'].includes(u.port)) throw bad('Only standard web ports are allowed');
  const h = u.hostname.toLowerCase();
  if (net.isIP(h.replace(/^\[|\]$/g, '')) || !HOST_OK.test(h) || /(^|\.)(localhost|local|internal|lan|home|corp)$/.test(h)) throw bad('Only public website domains can be checked');
  let addrs; try { addrs = await dnsP.lookup(h, { all: true }); } catch (e) { throw bad('Domain does not resolve: ' + h); }
  if (!addrs.length || addrs.some((a) => privateIp(a.address))) throw bad('Domain points to a private network address: ' + h);
  return u;
}
async function grab(raw, max, accept) {
  let u = await safeUrl(raw); const t0 = Date.now(); const hops = [];
  for (let i = 0; i < 4; i++) {
    const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 12000);
    let r;
    try { r = await fetch(u.href, { redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': UA, Accept: accept || 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'Accept-Language': 'en-US,en;q=0.8' } }); }
    catch (e) { clearTimeout(tm); const er = new Error(e.name === 'AbortError' ? 'Timed out after 12 s' : 'Could not connect (' + e.message + ')'); er.status = 502; throw er; }
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      clearTimeout(tm); hops.push({ status: r.status, url: u.href });
      u = await safeUrl(new URL(r.headers.get('location'), u).href); continue;
    }
    const type = (r.headers.get('content-type') || '').toLowerCase();
    let body = '';
    try {
      if (r.body && r.body.getReader) {
        const rd = r.body.getReader(); const chunks = []; let n = 0;
        for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > max) { chunks.push(value.slice(0, value.length - (n - max))); try { await rd.cancel(); } catch (e) { /* ignore */ } break; } chunks.push(value); }
        body = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
      } else body = (await r.text()).slice(0, max);
    } catch (e) { body = ''; } finally { clearTimeout(tm); }
    return { status: r.status, url: u.href, type, body, ms: Date.now() - t0, hops, xrobots: r.headers.get('x-robots-tag') || '' };
  }
  const er = new Error('Too many redirects'); er.status = 502; throw er;
}
const ent = (s) => String(s || '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&#(\d+);/g, (m, d) => { try { return String.fromCodePoint(+d); } catch (e) { return ' '; } }).replace(/&[a-z]+;/gi, ' ');
const txt = (s) => ent(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const attr = (tag, name) => { const m = tag.match(new RegExp('\\s' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i')); return m ? ent(m[2] != null ? m[2] : m[3] != null ? m[3] : m[4]).trim() : null; };
function metaBy(html, key, val) { const re = /<meta\b[^>]*>/gi; let m; while ((m = re.exec(html))) { const v = attr(m[0], key); if (v && v.toLowerCase() === val) return attr(m[0], 'content'); } return null; }
function schemaTypes(html) {
  const out = new Set(); const re = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi; let m, bad2 = 0;
  const walk = (o, d) => { if (!o || d > 8) return; if (Array.isArray(o)) return o.forEach((x) => walk(x, d + 1)); if (typeof o !== 'object') return; const t = o['@type']; (Array.isArray(t) ? t : t ? [t] : []).forEach((x) => out.add(String(x).replace(/^https?:\/\/schema\.org\//, ''))); Object.keys(o).forEach((k) => { if (k !== '@context' && typeof o[k] === 'object') walk(o[k], d + 1); }); };
  while ((m = re.exec(html))) { try { walk(JSON.parse(m[1].trim()), 0); } catch (e) { bad2++; } }
  (html.match(/itemtype\s*=\s*["']https?:\/\/schema\.org\/([A-Za-z]+)/gi) || []).forEach((x) => out.add(x.replace(/.*\//, '')));
  return { types: [...out].slice(0, 40), invalidBlocks: bad2 };
}
function analyse(g, kw) {
  const html = g.body || '';
  const head = (html.match(/<head\b[\s\S]*?<\/head>/i) || [html.slice(0, 60000)])[0];
  const bodyHtml = (html.match(/<body\b[\s\S]*<\/body>/i) || [html])[0].replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const mainHtml = bodyHtml.replace(/<(nav|footer|header)\b[\s\S]*?<\/\1>/gi, ' ');
  const words = txt(mainHtml).split(/\s+/).filter((w) => /[a-z0-9]/i.test(w));
  const hs = (n) => (bodyHtml.match(new RegExp('<h' + n + '\\b[^>]*>([\\s\\S]*?)<\\/h' + n + '>', 'gi')) || []).map(txt).filter(Boolean);
  const h1 = hs(1), h2 = hs(2), h3 = hs(3);
  const base = new URL(g.url); const root = base.hostname.replace(/^www\./, '');
  let intl = 0, ext = 0, nofollow = 0; const extDomains = new Set();
  (bodyHtml.match(/<a\b[^>]*>/gi) || []).forEach((a) => {
    const h = attr(a, 'href'); if (!h || /^(#|javascript:|mailto:|tel:)/i.test(h)) return;
    try { const u = new URL(h, base); if (!/^https?:$/.test(u.protocol)) return; const d = u.hostname.replace(/^www\./, ''); if (d === root || d.endsWith('.' + root)) intl++; else { ext++; extDomains.add(d); } if (/nofollow/i.test(attr(a, 'rel') || '')) nofollow++; } catch (e) { /* skip */ }
  });
  const imgs = bodyHtml.match(/<img\b[^>]*>/gi) || [];
  const noAlt = imgs.filter((t) => { const a = attr(t, 'alt'); return a == null || !a.trim(); }).length;
  const lazy = imgs.filter((t) => /loading\s*=\s*["']?lazy/i.test(t)).length;
  const title = txt((head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  const desc = metaBy(head, 'name', 'description');
  const robots = metaBy(head, 'name', 'robots') || '';
  let canonical = null; (head.match(/<link\b[^>]*>/gi) || []).forEach((l) => { if (/rel\s*=\s*["']?canonical/i.test(l)) canonical = attr(l, 'href'); });
  const hreflang = (head.match(/<link\b[^>]*hreflang/gi) || []).length;
  const sc = schemaTypes(html);
  const qHeads = h2.concat(h3).filter((h) => /\?\s*$/.test(h) || /^(what|how|why|when|where|which|who|can|does|do|is|are|should)\b/i.test(h));
  const out = {
    status: g.status, url: g.url, redirects: g.hops.length, ms: g.ms, bytes: Buffer.byteLength(html), https: base.protocol === 'https:',
    isHtml: /html/.test(g.type) || /<html/i.test(html.slice(0, 2000)),
    title, titleLen: title.length, desc: desc || '', descLen: desc ? desc.length : 0, canonical: canonical ? new URL(canonical, base).href : null,
    noindex: /noindex/i.test(robots) || /noindex/i.test(g.xrobots), lang: attr((html.match(/<html\b[^>]*>/i) || [''])[0], 'lang'),
    viewport: !!metaBy(head, 'name', 'viewport'), hreflang,
    og: !!(metaBy(head, 'property', 'og:title') || metaBy(head, 'property', 'og:image')), twitter: !!metaBy(head, 'name', 'twitter:card'),
    published: metaBy(head, 'property', 'article:published_time') || null, modified: metaBy(head, 'property', 'article:modified_time') || null, author: metaBy(head, 'name', 'author') || null,
    h1: h1.slice(0, 5), h1Count: h1.length, h2Count: h2.length, h3Count: h3.length, h2: h2.slice(0, 25), questionHeads: qHeads.slice(0, 15), questionCount: qHeads.length,
    words: words.length, internalLinks: intl, externalLinks: ext, externalDomains: extDomains.size, nofollow,
    images: imgs.length, imagesNoAlt: noAlt, imagesLazy: lazy, schema: sc.types, schemaInvalid: sc.invalidBlocks,
    lists: (bodyHtml.match(/<(ul|ol)\b/gi) || []).length, tables: (bodyHtml.match(/<table\b/gi) || []).length, videos: (bodyHtml.match(/<video\b/gi) || []).length + (bodyHtml.match(/<iframe\b[^>]*(youtube|vimeo|wistia)/gi) || []).length,
    lead: words.slice(0, 60).join(' '),
  };
  if (kw) {
    const k = kw.toLowerCase(); const esc2 = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s-]+');
    const re = new RegExp('(^|[^a-z0-9])' + esc2 + '([^a-z0-9]|$)', 'i'); const reG = new RegExp('(^|[^a-z0-9])' + esc2 + '(?=[^a-z0-9]|$)', 'gi');
    const full = words.join(' '); const n = (full.match(reG) || []).length;
    out.kw = { term: kw, inTitle: re.test(title), inDesc: re.test(desc || ''), inH1: h1.some((h) => re.test(h)), inH2: h2.filter((h) => re.test(h)).length, inUrl: re.test(decodeURIComponent(base.pathname).replace(/[-_/]+/g, ' ')), inLead: re.test(words.slice(0, 100).join(' ')), count: n, density: words.length ? n / words.length : 0 };
  }
  return out;
}
const AI_BOTS = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'PerplexityBot', 'Google-Extended', 'CCBot', 'Bingbot', 'Googlebot'];
function robotsRules(txt0) {
  const groups = []; let cur = null, lastUA = false;
  String(txt0 || '').split(/\r?\n/).forEach((line) => {
    const l = line.replace(/#.*/, '').trim(); const m = l.match(/^([a-z-]+)\s*:\s*(.*)$/i); if (!m) return;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'user-agent') { if (!lastUA || !cur) { cur = { ua: [], rules: [] }; groups.push(cur); } cur.ua.push(v.toLowerCase()); lastUA = true; return; }
    lastUA = false; if (cur && (k === 'allow' || k === 'disallow')) cur.rules.push({ allow: k === 'allow', path: v });
  });
  const sitemaps = (String(txt0 || '').match(/^\s*sitemap\s*:\s*(\S+)/gim) || []).map((x) => x.replace(/^\s*sitemap\s*:\s*/i, '')).slice(0, 10);
  const verdict = (bot) => {
    const b = bot.toLowerCase(); let g = groups.find((x) => x.ua.includes(b)); const specific = !!g; if (!g) g = groups.find((x) => x.ua.includes('*'));
    if (!g) return { bot, rule: 'allowed', specific: false };
    const root = g.rules.filter((r) => r.path === '/' || r.path === '/*'); const blockAll = root.some((r) => !r.allow) && !root.some((r) => r.allow);
    return { bot, rule: blockAll ? 'blocked' : g.rules.some((r) => !r.allow && r.path) ? 'partly blocked' : 'allowed', specific };
  };
  return { sitemaps, bots: AI_BOTS.map(verdict) };
}
async function siteFacts(origin) {
  const out = { origin, robots: null, llms: null };
  try { const r = await grab(origin + '/robots.txt', 300000, 'text/plain,*/*'); out.robots = r.status === 200 && !/html/.test(r.type) ? Object.assign({ found: true }, robotsRules(r.body)) : { found: false, status: r.status }; } catch (e) { out.robots = { found: false, error: e.message }; }
  try { const r = await grab(origin + '/llms.txt', 200000, 'text/plain,text/markdown,*/*'); out.llms = { found: r.status === 200 && !/html/.test(r.type) && r.body.trim().length > 20, status: r.status, chars: r.body.length }; } catch (e) { out.llms = { found: false, error: e.message }; }
  return out;
}
async function pagecmp(b, now) {
  const urls = [...new Set((Array.isArray(b.urls) ? b.urls : []).map((u) => String(u || '').trim()).filter(Boolean))].slice(0, 6);
  if (!urls.length) throw bad('Expected urls: 1 to 6 page URLs');
  const kw = String(b.kw || '').trim().slice(0, 80);
  const rows = await pool(urls, 6, async (u) => {
    try { const g = await grab(u, 2000000); const a = analyse(g, kw); a.input = u; return a; }
    catch (e) { return { input: u, error: e.message }; }
  });
  const origins = [...new Set(rows.filter((r) => !r.error).map((r) => new URL(r.url).origin))];
  const sites = {}; (await pool(origins, 6, siteFacts)).forEach((s) => (sites[s.origin] = s));
  rows.forEach((r) => { if (!r.error) r.site = sites[new URL(r.url).origin] || null; });
  return { rows, kw: kw || null, source: 'Live page fetch by SEO OS (server side)', note: 'Single fetch of the HTML as served; content added later by JavaScript is not counted.', retrievedAt: now };
}

/* ---------- kind "pagemeta" (added r6): title and publication date of up to 10 public pages ----------
   Reads the HTML as served: title from og:title, else <title>, else the first <h1>; publication date from
   article:published_time, itemprop/JSON-LD datePublished, common date meta tags or the first <time datetime>.
   Anything not found is returned as null (the report shows N/A); nothing is guessed. r7: also returns the canonical
   link (absolute), the URL after redirects and the last-modified date (labelled; never used as the publication date). */
function isoDate(v) { const m = String(v || '').match(/(\d{4})-(\d{2})-(\d{2})/); return m ? m[1] + '-' + m[2] + '-' + m[3] : null; }
function pageMetaOf(html) {
  const head = (html.match(/<head\b[\s\S]*?<\/head>/i) || [html.slice(0, 200000)])[0];
  const og = metaBy(head, 'property', 'og:title'); const tt = (head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i) || [])[1]; const h1 = (html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [])[1];
  const title = og ? { v: og, src: 'og:title' } : tt && txt(tt) ? { v: txt(tt), src: '<title>' } : h1 && txt(h1) ? { v: txt(h1), src: '<h1>' } : null;
  let pub = null; const tryP = (v, src) => { if (!pub && isoDate(v)) pub = { v: isoDate(v), src }; };
  tryP(metaBy(head, 'property', 'article:published_time'), 'article:published_time');
  const ip = html.match(/<[^>]+itemprop\s*=\s*["']datePublished["'][^>]*>/i); if (ip) tryP(attr(ip[0], 'content') || attr(ip[0], 'datetime'), 'itemprop datePublished');
  if (!pub) { const re = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi; let m; while (!pub && (m = re.exec(html))) { const d = m[1].match(/"datePublished"\s*:\s*"([^"]+)"/); if (d) tryP(d[1], 'JSON-LD datePublished'); } }
  ['publish-date', 'publish_date', 'pubdate', 'date', 'dc.date', 'dc.date.issued'].forEach((k) => tryP(metaBy(head, 'name', k), 'meta ' + k));
  if (!pub) { const t = html.match(/<time\b[^>]*datetime\s*=\s*["']([^"']+)["']/i); if (t) tryP(t[1], '<time datetime>'); }
  // r7: last-modified is returned separately and is never used as the publication date
  let mod = null; const tryM = (v, src) => { if (!mod && isoDate(v)) mod = { v: isoDate(v), src }; };
  tryM(metaBy(head, 'property', 'article:modified_time'), 'article:modified_time'); tryM(metaBy(head, 'property', 'og:updated_time'), 'og:updated_time');
  const im = html.match(/<[^>]+itemprop\s*=\s*["']dateModified["'][^>]*>/i); if (im) tryM(attr(im[0], 'content') || attr(im[0], 'datetime'), 'itemprop dateModified');
  if (!mod) { const re = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi; let m; while (!mod && (m = re.exec(html))) { const d = m[1].match(/"dateModified"\s*:\s*"([^"]+)"/); if (d) tryM(d[1], 'JSON-LD dateModified'); } }
  let canonical = null; (head.match(/<link\b[^>]*>/gi) || []).forEach((l) => { if (!canonical && /rel\s*=\s*["']?canonical/i.test(l)) canonical = attr(l, 'href'); });
  return { title: title ? title.v.slice(0, 300) : null, titleSource: title ? title.src : null, published: pub ? pub.v : null, publishedSource: pub ? pub.src : null, modified: mod ? mod.v : null, modifiedSource: mod ? mod.src : null, canonicalRaw: canonical };
}
async function pagemeta(b, now) {
  const urls = [...new Set((Array.isArray(b.urls) ? b.urls : []).map((u) => String(u || '').trim()).filter(Boolean))].slice(0, 10);
  if (!urls.length) throw bad('Expected urls: 1 to 10 page URLs');
  const rows = await pool(urls, 5, async (u) => {
    try {
      const g = await grab(u, 1500000);
      const base = { input: u, url: g.url, status: g.status, redirects: g.hops.length, redirectedTo: g.hops.length ? g.url : null };
      if (g.status >= 400) return Object.assign(base, { title: null, published: null, error: 'HTTP ' + g.status });
      const m = pageMetaOf(g.body || ''); let canonical = null; try { canonical = m.canonicalRaw ? new URL(m.canonicalRaw, g.url).href : null; } catch (e) { canonical = null; }
      delete m.canonicalRaw; return Object.assign(base, m, { canonical });
    } catch (e) { return { input: u, error: e.message, title: null, published: null }; }
  });
  return { rows, source: 'Live page fetch by Dashboard OS (server side): og:title / <title> and published-date markup', retrievedAt: now };
}

/* ---------- kind "semcmp": Semrush data for the Competitor Analysis agent (added 2026-10-26) ----------
   {domain, comps:[up to 4 domains], database, parts:['overview','keywords','weak','backlinks'], limit 10–100}
   overview  domain_ranks per domain (organic keywords, traffic, traffic cost) + backlinks_comparison (Authority Score,
             backlinks, referring domains)
   keywords  domain_domains "untapped": keywords at least one competitor ranks for and the property does not (content gap)
   weak      domain_domains all keywords of the property with competitor positions (where a competitor ranks higher)
   backlinks backlinks_refdomains for each competitor and the property → referring domains that link to competitors but are
             not among the property's top referring domains (backlink gap, approximate)
   Uses SEMRUSH_API_KEY on the server. Spends Semrush API units; the estimate is returned with the data. */
const SEM_ORGANIC = 'https://api.semrush.com/';
const SEM_BL = 'https://api.semrush.com/analytics/v1/';
const DOM_OK = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const SEM_DB = /^[a-z]{2}(-ext)?$/;
function semParse(txt) {
  const t = String(txt || '').trim();
  if (/^ERROR\s+\d+/.test(t)) {
    const n = +(t.match(/^ERROR\s+(\d+)/) || [])[1];
    if (n === 50) return { rows: [], headers: [] };
    const code = n === 132 || n === 133 || /UNITS/i.test(t) ? 'no_units' : n === 120 || n === 121 ? 'bad_key' : 'semrush_error';
    return { error: t.slice(0, 200), code };
  }
  const lines = t.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return { rows: [], headers: [] };
  const headers = lines[0].split(';').map((h) => h.trim());
  const rows = lines.slice(1).map((l) => { const v = l.split(';'); const o = {}; headers.forEach((h, i) => (o[h] = v[i] != null ? v[i].trim() : '')); return o; });
  return { rows, headers };
}
async function semGet(base, params) {
  const key = process.env.SEMRUSH_API_KEY;
  const raw = params.__raw || ''; const p0 = Object.assign({ key }, params); delete p0.__raw;
  const q = new URLSearchParams(p0);
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 25000);
  try {
    const r = await fetch(base + '?' + q.toString() + (raw ? '&' + raw : ''), { signal: ctrl.signal });
    const txt = await r.text();
    const p = semParse(txt);
    if (!r.ok && !p.error) return { error: 'Semrush HTTP ' + r.status, code: 'semrush_error' };
    return p;
  } catch (e) { return { error: e.name === 'AbortError' ? 'Semrush timed out' : 'Semrush: ' + e.message, code: 'semrush_error' }; } finally { clearTimeout(t); }
}
const num = (v) => { if (v == null || String(v).trim() === '') return null; const n = Number(String(v).replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
const col = (headers, re) => headers.find((h) => re.test(h));
async function semcmp(b, now) {
  if (!process.env.SEMRUSH_API_KEY) { const e = new Error('Semrush is not set up: add SEMRUSH_API_KEY in Vercel → Settings → Environment Variables, then redeploy.'); e.status = 503; e.code = 'semrush_not_configured'; throw e; }
  const clean = (d) => String(d || '').toLowerCase().trim().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '');
  const me = clean(b.domain); if (!DOM_OK.test(me)) throw bad('Expected the property domain');
  const comps = [...new Set((Array.isArray(b.comps) ? b.comps : []).map(clean).filter((d) => DOM_OK.test(d) && d !== me))].slice(0, 4);
  if (!comps.length) throw bad('Expected 1–4 competitor domains');
  const db = SEM_DB.test(String(b.database || '')) ? String(b.database) : 'us';
  const parts = (Array.isArray(b.parts) ? b.parts : ['overview', 'keywords', 'backlinks']).filter((p) => ['overview', 'keywords', 'weak', 'backlinks'].includes(p));
  const limit = Math.max(10, Math.min(100, +b.limit || 30));
  const all = [me].concat(comps);
  const out = { domain: me, comps, database: db, limit, parts, source: 'Semrush API (third-party estimates)', retrievedAt: now, errors: [] };
  let stop = null; // first "no units" / bad key error stops further calls
  const run = async (name, base, params) => { if (stop) return { error: stop.error, code: stop.code }; const r = await semGet(base, params); if (r.code === 'no_units' || r.code === 'bad_key') stop = r; if (r.error) out.errors.push({ report: name, error: r.error, code: r.code }); return r; };

  if (parts.includes('overview')) {
    const ranks = await pool(all, 3, (d) => run('domain_ranks', SEM_ORGANIC, { type: 'domain_ranks', domain: d, database: db, export_columns: 'Dn,Rk,Or,Ot,Oc' }));
    out.overview = all.map((d, i) => { const r = ranks[i]; const row = r && r.rows && r.rows[0]; if (!row) return { domain: d, error: r && r.error ? r.error : null }; const H = r.headers; return { domain: d, rank: num(row[col(H, /^rank$/i)]), keywords: num(row[col(H, /organic keywords/i)]), traffic: num(row[col(H, /organic traffic/i)]), trafficCost: num(row[col(H, /organic cost/i)]) }; });
    const q = { type: 'backlinks_comparison', export_columns: 'target,ascore,backlinks_num,domains_num,follows_num,nofollows_num' };
    // targets[] repeats, so that part of the query is built by hand
    const bl = await run('backlinks_comparison', SEM_BL, Object.assign({}, q, { __raw: all.map((d) => 'targets[]=' + encodeURIComponent(d) + '&target_types[]=root_domain').join('&') }));
    out.authority = (bl.rows || []).map((r) => ({ domain: clean(r.target), ascore: num(r.ascore), backlinks: num(r.backlinks_num), refdomains: num(r.domains_num), follow: num(r.follows_num), nofollow: num(r.nofollows_num) }));
  }
  const mapGap = (r) => {
    const H = r.headers || []; const kw = col(H, /^keyword$/i) || H[0]; const vol = col(H, /search volume/i); const kd = col(H, /difficulty/i); const cpc = col(H, /^cpc/i); const intent = col(H, /intent/i);
    return (r.rows || []).map((row) => { const pos = {}; all.forEach((d) => { const h = H.find((x) => clean(x) === d); if (h) pos[d] = num(row[h]) || 0; }); return { kw: row[kw], vol: num(row[vol]), kd: num(row[kd]), cpc: num(row[cpc]), intent: intent ? row[intent] : null, pos }; }).filter((x) => x.kw);
  };
  if (parts.includes('keywords')) {
    const domains = ['*|or|' + comps[0]].concat(comps.slice(1).map((d) => '+|or|' + d)).concat(['-|or|' + me]).join('|');
    const r = await run('domain_domains (untapped)', SEM_ORGANIC, { type: 'domain_domains', domains, database: db, display_limit: String(limit), display_sort: 'nq_desc' });
    out.keywordGap = r.error ? null : mapGap(r);
  }
  if (parts.includes('weak')) {
    const domains = ['*|or|' + me].concat(comps.map((d) => '+|or|' + d)).join('|');
    const r = await run('domain_domains (all)', SEM_ORGANIC, { type: 'domain_domains', domains, database: db, display_limit: String(limit), display_sort: 'nq_desc' });
    out.weak = r.error ? null : mapGap(r).filter((x) => x.pos[me] > 0 && comps.some((d) => x.pos[d] > 0 && x.pos[d] < x.pos[me]));
  }
  if (parts.includes('backlinks')) {
    const cols = 'domain_ascore,domain,backlinks_num';
    const mine = await run('backlinks_refdomains (property)', SEM_BL, { type: 'backlinks_refdomains', target: me, target_type: 'root_domain', export_columns: cols, display_sort: 'domain_ascore_desc', display_limit: String(Math.min(300, limit * 3)) });
    const theirs = await pool(comps, 2, (d) => run('backlinks_refdomains (' + d + ')', SEM_BL, { type: 'backlinks_refdomains', target: d, target_type: 'root_domain', export_columns: cols, display_sort: 'domain_ascore_desc', display_limit: String(limit) }));
    if (!mine.error) {
      const have = new Set((mine.rows || []).map((r) => clean(r.domain)));
      const gap = {};
      comps.forEach((d, i) => (theirs[i].rows || []).forEach((r) => { const rd = clean(r.domain); if (!rd || have.has(rd) || rd === me || comps.includes(rd)) return; const g = gap[rd] = gap[rd] || { domain: rd, ascore: num(r.domain_ascore), links: {}, count: 0 }; g.links[d] = num(r.backlinks_num); g.count = Object.keys(g.links).length; }));
      out.backlinkGap = Object.values(gap).sort((a, c) => c.count - a.count || (c.ascore || 0) - (a.ascore || 0)).slice(0, 100);
      out.backlinkNote = 'Referring domains among each competitor\'s top ' + limit + ' (by Authority Score) that are not among the property\'s top ' + Math.min(300, limit * 3) + ' referring domains.';
    }
  }
  // unit estimate (Semrush price list: domain_ranks 10/line, domain_domains 80/line; backlinks reports also use units and are not included)
  out.unitsEstimate = (parts.includes('overview') ? all.length * 10 : 0) + (parts.includes('keywords') ? limit * 80 : 0) + (parts.includes('weak') ? limit * 80 : 0);
  if (stop) out.stopped = { code: stop.code, error: stop.error };
  return out;
}

module.exports = { KINDS, handle, _pageMetaOf: pageMetaOf };
