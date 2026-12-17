// AI visibility monitor (GEO / AEO), version 2 (2026-10-28). Follows the ai-visibility-monitor method of the
// SEO-AEO-GEO Ultimate skills: a frozen, hash-pinned question set per website, repeated answer captures per engine,
// citation and mention observations kept apart, explicit metrics with numerator, denominator and a 95% Wilson
// confidence range, missing access recorded as a gap (never as a negative result), and run-to-run comparison described
// as observational drift only (no cause is inferred). Runs are saved on the server per website, so every login of that
// website and every device sees the same history.
//
//   GET                       engines and how each one is reached
//   GET  ?domain=d            the frozen question set and the saved runs (summaries) for website d
//   GET  ?domain=d&run=id     one saved run with every answer
//   POST {action:'freeze', domain, prompts:[{text, origin, source}], competitors, locale}  → new question set version
//   POST {action:'cell', domain, corpus, run, prompt, engine, repeat}  → one answer capture (signed by the server)
//   POST {action:'save', domain, corpus, run, plan:{engines, repeats}, cells}  → checks signatures, scores, saves
//
// Engines: Claude through ANTHROPIC_API_KEY (Anthropic web search tool). ChatGPT, Gemini and Perplexity through their
// own API keys when set (OPENAI_API_KEY, GEMINI_API_KEY, PERPLEXITY_API_KEY), otherwise through the OpenRouter key from
// the master dashboard: Perplexity Sonar searches natively; OpenAI and Gemini models use OpenRouter's web plugin, which
// is OpenRouter's search, not the engine's own. API answers can differ from the consumer apps (ChatGPT app, Google AI
// Overviews and AI Mode are not observable here and are listed as gaps).
// Brand matching keeps the rule from 2026-10-21: the website's exact domain only, unless the domain is listed in
// MONITOR_ALIAS_DOMAINS; a mention is read from the answer text only, never inferred from a citation.
// OpenRouter calls use providers that do not collect prompts (data_collection: deny); an engine with no such provider is
// recorded as a gap. MONITOR_ALLOW_DATA_COLLECTION=1 lifts that rule (the questions are public search questions).
const crypto = require('crypto');
const L = require('./_lib');
const { orKey } = require('./_orkey');
const E = process.env;
const APP = () => (E.APP_URL || 'https://seo-os-smoky.vercel.app').replace(/\/+$/, '');
const OR = (E.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const now = () => new Date().toISOString();
const clean = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const LIMITS = { prompts: 12, engines: 4, repeats: 3, competitors: 6 };
const SYS = 'Answer the question the way a helpful AI assistant would for a member of the public. Search the web, recommend specific companies, brands or websites where relevant, and cite your sources.';
const CORPUS_SCHEMA = 'dashos.query-corpus/2.0.0';
const RUN_SCHEMA = 'dashos.visibility-run/2.0.0';
const DEF = {
  mention_rate: { id: 'mention_rate.v1', text: 'Answers whose text names the website (exact domain, or approved aliases) ÷ answers observed with access.' },
  citation_rate: { id: 'citation_rate.v1', text: 'Answers with at least one cited source ÷ answers observed with access.' },
  brand_citation_rate: { id: 'brand_citation_rate.v1', text: 'Answers citing at least one page on the website ÷ answers observed with access.' },
  cited_source_share: { id: 'cited_source_share.v1', text: 'Distinct cited sources on the website ÷ all distinct cited sources, summed over answers observed with access.' },
  competitor_mention_rate: { id: 'competitor_mention_rate.v1', text: 'Answers whose text names the competitor domain ÷ answers observed with access.' },
};

/* ---------- storage (private Blob) ---------- */
let blobLib = null;
const blob = () => { if (!E.BLOB_READ_WRITE_TOKEN) return null; try { return (blobLib = blobLib || require('@vercel/blob')); } catch (e) { return null; } };
async function bget(path) {
  const b = blob(); if (!b) return null;
  try { const r = await b.get(path, { access: 'private', useCache: false }); return r && r.statusCode === 200 && r.stream ? JSON.parse(await new Response(r.stream).text()) : null; } catch (e) { return null; }
}
async function bput(path, obj) {
  const b = blob(); if (!b) { const e = new Error('Storage is not set up (BLOB_READ_WRITE_TOKEN is missing).'); e.status = 503; throw e; }
  await b.put(path, JSON.stringify(obj), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json', cacheControlMaxAge: 60 });
}
const P = (d) => 'monitor/' + d + '/';

/* ---------- engines ---------- */
let MODELS = { at: 0, ids: [] };
async function orModels() {
  if (MODELS.at && Date.now() - MODELS.at < 3600000) return MODELS.ids;
  try { const r = await fetchT(OR + '/models', {}, 10000); const j = await r.json(); MODELS = { at: Date.now(), ids: (j.data || []).map((m) => m.id) }; } catch (e) { MODELS = { at: Date.now() - 3000000, ids: MODELS.ids }; }
  return MODELS.ids;
}
const first = (ids, prefs, re) => prefs.find((p) => ids.includes(p)) || ids.filter((id) => re.test(id)).sort().reverse()[0] || null;
async function plan() {
  const k = await orKey(); const ids = k ? await orModels() : [];
  const out = {};
  out.claude = E.ANTHROPIC_API_KEY ? { label: 'Claude', via: 'anthropic', model: E.ANTHROPIC_MONITOR_MODEL || E.ANTHROPIC_MODEL || 'claude-sonnet-5-5', method: 'Anthropic API with its web search tool' } : { label: 'Claude', via: null, setup: 'Add ANTHROPIC_API_KEY in Vercel.' };
  if (E.OPENAI_API_KEY) out.chatgpt = { label: 'ChatGPT', via: 'openai', model: E.OPENAI_MODEL || 'gpt-5.5', method: 'OpenAI API with its web search tool' };
  else if (k) {
    const native = E.MONITOR_OR_CHATGPT || first(ids, [], /^openai\/gpt-[\w.-]*search/);
    const m = native || first(ids, ['openai/gpt-5-mini', 'openai/gpt-4.1-mini', 'openai/gpt-4o-mini'], /^openai\/gpt-[\d.]+(-mini)?$/);
    out.chatgpt = m ? { label: 'ChatGPT', via: 'openrouter', model: native ? m : m + ':online', method: native ? 'OpenRouter, OpenAI search model' : 'OpenRouter, OpenAI model with OpenRouter web search (not ChatGPT’s own search)' } : { label: 'ChatGPT', via: null, setup: 'No OpenAI model is available on OpenRouter right now.' };
  } else out.chatgpt = { label: 'ChatGPT', via: null, setup: 'Save the OpenRouter key in the master dashboard (or add OPENAI_API_KEY).' };
  if (E.GEMINI_API_KEY) out.gemini = { label: 'Gemini', via: 'gemini', model: E.GEMINI_MODEL || 'gemini-2.5-flash', method: 'Google AI API with Google Search grounding' };
  else if (k) {
    const m = E.MONITOR_OR_GEMINI || first(ids, ['google/gemini-2.5-flash', 'google/gemini-2.0-flash-001'], /^google\/gemini-[\d.]+-flash$/);
    out.gemini = m ? { label: 'Gemini', via: 'openrouter', model: /:online$/.test(m) ? m : m + ':online', method: 'OpenRouter, Gemini model with OpenRouter web search (not Google Search grounding)' } : { label: 'Gemini', via: null, setup: 'No Gemini model is available on OpenRouter right now.' };
  } else out.gemini = { label: 'Gemini', via: null, setup: 'Save the OpenRouter key in the master dashboard (or add GEMINI_API_KEY).' };
  if (E.PERPLEXITY_API_KEY) out.perplexity = { label: 'Perplexity', via: 'perplexity', model: E.PERPLEXITY_MODEL || 'sonar', method: 'Perplexity Sonar API (native web search)' };
  else if (k) {
    const m = E.MONITOR_OR_PERPLEXITY || first(ids, ['perplexity/sonar'], /^perplexity\/sonar/);
    out.perplexity = m ? { label: 'Perplexity', via: 'openrouter', model: m, method: 'OpenRouter, Perplexity Sonar (native web search)' } : { label: 'Perplexity', via: null, setup: 'Perplexity Sonar is not available on OpenRouter right now.' };
  } else out.perplexity = { label: 'Perplexity', via: null, setup: 'Save the OpenRouter key in the master dashboard (or add PERPLEXITY_API_KEY).' };
  return out;
}
async function fetchT(url, opts, ms) { const c = new AbortController(); const t = setTimeout(() => c.abort(), ms); try { return await fetch(url, Object.assign({}, opts, { signal: c.signal })); } finally { clearTimeout(t); } }
async function post(url, headers, body, ms) {
  let r; try { r = await fetchT(url, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, headers), body: JSON.stringify(body) }, ms); } catch (e) { throw new Error(e.name === 'AbortError' ? 'timed out' : e.message); }
  let j = null; try { j = await r.json(); } catch (e) { /* ignore */ }
  if (!r.ok) { const e = new Error(String((j && j.error && (j.error.message || j.error)) || ('HTTP ' + r.status)).slice(0, 300)); e.status = r.status; throw e; }
  return j;
}
const RUN = {
  async anthropic(e, q, ms) {
    const j = await post((E.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, '') + '/v1/messages', { 'x-api-key': E.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      { model: e.model, max_tokens: 1200, system: SYS, tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }], messages: [{ role: 'user', content: q }] }, ms);
    const text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    const urls = []; const consulted = [];
    (j.content || []).forEach((c) => { if (c.type === 'text') (c.citations || []).forEach((x) => x.url && urls.push({ url: x.url, title: x.title || '' })); if (c.type === 'web_search_tool_result' && Array.isArray(c.content)) c.content.forEach((x) => x.url && consulted.push(x.url)); });
    const queries = (j.content || []).filter((c) => c.type === 'server_tool_use' && c.input && c.input.query).map((c) => clean(c.input.query, 200));
    const u = j.usage || {}; const searches = (u.server_tool_use && u.server_tool_use.web_search_requests) || queries.length;
    return { text, urls, consulted, queries, model: j.model || e.model, usage: { in: u.input_tokens || 0, out: u.output_tokens || 0, cost: ((u.input_tokens || 0) * 3 + (u.output_tokens || 0) * 15) / 1e6 + searches * 0.01, estimated: true } };
  },
  async openai(e, q, ms) {
    const j = await post((E.OPENAI_BASE_URL || 'https://api.openai.com').replace(/\/+$/, '') + '/v1/responses', { authorization: 'Bearer ' + E.OPENAI_API_KEY }, { model: e.model, tools: [{ type: 'web_search' }], instructions: SYS, input: q }, ms);
    let text = ''; const urls = [];
    (j.output || []).forEach((o) => { if (o.type === 'message') (o.content || []).forEach((c) => { if (c.text) text += c.text; (c.annotations || []).forEach((a) => a.type === 'url_citation' && a.url && urls.push({ url: a.url, title: a.title || '' })); }); });
    if (!text && j.output_text) text = j.output_text;
    const u = j.usage || {};
    return { text, urls, consulted: [], queries: [], model: j.model || e.model, usage: { in: u.input_tokens || 0, out: u.output_tokens || 0, cost: null, estimated: true } };
  },
  async perplexity(e, q, ms) {
    const j = await post((E.PERPLEXITY_BASE_URL || 'https://api.perplexity.ai').replace(/\/+$/, '') + '/chat/completions', { authorization: 'Bearer ' + E.PERPLEXITY_API_KEY }, { model: e.model, messages: [{ role: 'system', content: SYS }, { role: 'user', content: q }] }, ms);
    const text = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
    const urls = (j.search_results && j.search_results.length ? j.search_results.map((s) => ({ url: s.url, title: s.title || '' })) : (j.citations || []).map((x) => ({ url: x, title: '' })));
    const u = j.usage || {};
    return { text, urls, consulted: [], queries: [], model: j.model || e.model, usage: { in: u.prompt_tokens || 0, out: u.completion_tokens || 0, cost: null, estimated: true } };
  },
  async gemini(e, q, ms) {
    const j = await post((E.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '') + '/v1beta/models/' + encodeURIComponent(e.model) + ':generateContent', { 'x-goog-api-key': E.GEMINI_API_KEY },
      { systemInstruction: { parts: [{ text: SYS }] }, contents: [{ role: 'user', parts: [{ text: q }] }], tools: [{ google_search: {} }] }, ms);
    const cand = (j.candidates || [])[0] || {};
    const text = ((cand.content && cand.content.parts) || []).map((p) => p.text || '').join('');
    const gm = cand.groundingMetadata || cand.grounding_metadata || {};
    const urls = (gm.groundingChunks || gm.grounding_chunks || []).map((c) => c.web).filter(Boolean).map((w) => ({ url: w.uri, title: w.title || '' }));
    const queries = (gm.webSearchQueries || gm.web_search_queries || []).map((x) => clean(x, 200));
    return { text, urls, consulted: [], queries, model: e.model, usage: { in: 0, out: 0, cost: null, estimated: true } };
  },
  async openrouter(e, q, ms) {
    const k = await orKey();
    const j = await post(OR + '/chat/completions', { authorization: 'Bearer ' + k, 'HTTP-Referer': APP(), 'X-Title': 'Dashboard OS AI visibility monitor' },
      { model: e.model, max_tokens: 1200, messages: [{ role: 'system', content: SYS }, { role: 'user', content: q }], usage: { include: true }, provider: E.MONITOR_ALLOW_DATA_COLLECTION === '1' ? { allow_fallbacks: true } : { data_collection: 'deny', allow_fallbacks: true } }, ms);
    const msg = (j.choices && j.choices[0] && j.choices[0].message) || {};
    const text = typeof msg.content === 'string' ? msg.content : Array.isArray(msg.content) ? msg.content.map((c) => c.text || '').join('') : '';
    const urls = [];
    (msg.annotations || []).forEach((a) => { const c = a.url_citation || a; if (a.type === 'url_citation' && c.url) urls.push({ url: c.url, title: c.title || '' }); });
    if (!urls.length) (j.search_results || []).forEach((s) => s.url && urls.push({ url: s.url, title: s.title || '' }));
    if (!urls.length) (j.citations || []).forEach((x) => typeof x === 'string' && urls.push({ url: x, title: '' }));
    const u = j.usage || {};
    return { text, urls, consulted: [], queries: [], model: j.model || e.model, usage: { in: u.prompt_tokens || 0, out: u.completion_tokens || 0, cost: typeof u.cost === 'number' ? u.cost : null, estimated: typeof u.cost !== 'number' } };
  },
};

/* ---------- matching ---------- */
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const termRe = (t) => new RegExp('(^|[^a-z0-9])' + reEsc(t.toLowerCase()) + '($|[^a-z0-9])', 'i');
// whole domain only: site-a.example, precisionsite-b.example, my-site-b.example and site-b.example.au do not match site-b.example
const domRe = (d) => new RegExp('(?<![a-z0-9.\\-])(?:www\\.)?' + reEsc(d.toLowerCase()) + '(?![a-z0-9\\-])(?!\\.[a-z0-9])', 'i');
const isDomainLike = (t) => /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(t);
const domainOk = (d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d);
const ALIAS_OK = () => new Set(String(E.MONITOR_ALIAS_DOMAINS || '').split(',').map((s) => s.trim().toLowerCase().replace(/^www\./, '')).filter(Boolean));
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; } };
// Gemini (direct) returns Google redirect links: the source domain is the title
const srcHost = (x) => { const h = hostOf(x.url); return /vertexaisearch|googleusercontent|(^|\.)google\.com$/.test(h) && x.title && isDomainLike(String(x.title).replace(/^www\./, '')) ? String(x.title).toLowerCase().replace(/^www\./, '') : h; };
function canon(url) {
  try {
    const u = new URL(url); u.hash = '';
    [...u.searchParams.keys()].forEach((k) => { if (/^(utm_|gclid$|fbclid$|msclkid$|ref$|ref_src$)/i.test(k)) u.searchParams.delete(k); });
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    let path = u.pathname.replace(/\/+$/, '') || '/';
    return u.protocol + '//' + host + path + (u.searchParams.toString() ? '?' + u.searchParams.toString() : '');
  } catch (e) { return String(url); }
}
const onDomain = (host, d) => !!d && (host === d || host.endsWith('.' + d));

/* ---------- signing (a saved run can only contain answers this server captured) ---------- */
const skey = () => crypto.createHash('sha256').update('dashos-monitor-v2:' + (E.TOKEN_ENCRYPTION_KEY || E.DASHBOARD_PASSWORD || '')).digest();
const sign = (o) => crypto.createHmac('sha256', skey()).update(JSON.stringify(o)).digest('base64url');
function verify(cell) { if (!cell || typeof cell !== 'object' || !cell.sig) return false; const c = Object.assign({}, cell); const s = c.sig; delete c.sig; const a = Buffer.from(String(s)), b = Buffer.from(sign(c)); return a.length === b.length && crypto.timingSafeEqual(a, b); }

/* ---------- statistics ---------- */
function wilson(k, n) {
  if (!n) return null; const z = 1.96, p = k / n, z2 = z * z;
  const c = (p + z2 / (2 * n)) / (1 + z2 / n), h = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return [Math.max(0, +(c - h).toFixed(4)), Math.min(1, +(c + h).toFixed(4))];
}
const rate = (k, n, def) => ({ definition_id: def.id, numerator: k, denominator: n, value: n ? +(k / n).toFixed(4) : null, ci95: wilson(k, n), ci_method: n ? 'wilson' : 'not-estimated' });
function score(cells, corpus) {
  const scope = (list) => {
    const ok = list.filter((c) => c.access === 'ok');
    const srcAll = ok.reduce((a, c) => a + c.distinct_sources, 0), srcBrand = ok.reduce((a, c) => a + c.brand_sources, 0);
    const comps = {}; (corpus.competitors || []).forEach((d) => { comps[d] = rate(ok.filter((c) => (c.competitors_mentioned || []).includes(d)).length, ok.length, DEF.competitor_mention_rate); });
    return {
      attempted: list.length, observed: ok.length, gaps: list.length - ok.length,
      mention_rate: rate(ok.filter((c) => c.brand_mentioned).length, ok.length, DEF.mention_rate),
      citation_rate: rate(ok.filter((c) => c.distinct_sources > 0).length, ok.length, DEF.citation_rate),
      brand_citation_rate: rate(ok.filter((c) => c.brand_cited).length, ok.length, DEF.brand_citation_rate),
      cited_source_share: { definition_id: DEF.cited_source_share.id, numerator: srcBrand, denominator: srcAll, value: srcAll ? +(srcBrand / srcAll).toFixed(4) : null, ci95: null, ci_method: 'not-estimated', note: 'Sources cluster within answers, so no simple confidence range is given.' },
      competitor_mention_rate: comps,
    };
  };
  const engines = {}; [...new Set(cells.map((c) => c.engine))].forEach((e) => { engines[e] = scope(cells.filter((c) => c.engine === e)); });
  const prompts = {}; (corpus.prompts || []).forEach((p) => { const l = cells.filter((c) => c.prompt_id === p.id && c.access === 'ok'); prompts[p.id] = { observed: l.length, mentioned: l.filter((c) => c.brand_mentioned).length, brand_cited: l.filter((c) => c.brand_cited).length, by_engine: Object.fromEntries([...new Set(l.map((c) => c.engine))].map((e) => [e, { observed: l.filter((c) => c.engine === e).length, mentioned: l.filter((c) => c.engine === e && c.brand_mentioned).length }])) }; });
  return { overall: scope(cells), engines, prompts, answer_accuracy: { state: 'not-estimated', reason: 'No ground-truth facts are declared for this website.' }, referral_rate: { state: 'omitted', reason: 'Needs a GA4 referral export bound to the run; see the dashboard’s GA4 AI-referral reports instead.' } };
}
function compare(cur, prev) {
  if (!prev) return { state: 'no-prior-run' };
  const why = [];
  if (prev.corpus_sha256 !== cur.corpus_sha256) why.push('different question set version');
  if (prev.plan.repeats !== cur.plan.repeats) why.push('different number of repeats');
  const out = { prior_run: prev.id, prior_observed_at: prev.finished_at, comparable: !why.length, reasons: why, wording: 'Observational drift between two runs. It does not show what caused a change.', engines: {} };
  if (why.length) return out;
  const metr = ['mention_rate', 'citation_rate', 'brand_citation_rate'];
  const one = (a, b) => { const r = {}; metr.forEach((m) => { const x = a[m], y = b[m]; if (!x || !y || x.value == null || y.value == null) { r[m] = { state: 'not-comparable', reason: 'no observed answers in one of the runs' }; return; } const overlap = x.ci95 && y.ci95 && x.ci95[0] <= y.ci95[1] && y.ci95[0] <= x.ci95[1]; r[m] = { delta_pp: +((x.value - y.value) * 100).toFixed(1), ranges_overlap: !!overlap }; }); return r; };
  out.overall = one(cur.metrics.overall, prev.metrics.overall);
  Object.keys(cur.metrics.engines).forEach((e) => { if (prev.metrics.engines[e]) { out.engines[e] = one(cur.metrics.engines[e], prev.metrics.engines[e]); const mc = (cur.models || {})[e], mp = (prev.models || {})[e]; if (mc && mp && mc !== mp) out.engines[e].model_changed = mp + ' → ' + mc; } else out.engines[e] = { state: 'not-comparable', reason: 'engine not in the prior run' }; });
  return out;
}

/* ---------- handler ---------- */
const bodyOf = (req) => { let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = null; } } return b && typeof b === 'object' ? b : null; };
const fail = (res, status, error, code) => L.send(res, status, { error, code });
const summary = (r) => ({ id: r.id, started_at: r.started_at, finished_at: r.finished_at, corpus_sha256: r.corpus_sha256, corpus_version: r.corpus_version, plan: r.plan, models: r.models, observed: r.metrics.overall.observed, attempted: r.metrics.overall.attempted, mention_rate: r.metrics.overall.mention_rate.value, citation_rate: r.metrics.overall.citation_rate.value, brand_citation_rate: r.metrics.overall.brand_citation_rate.value, by: r.by });

module.exports = async (req, res) => {
  const q = req.query || {};
  try {
    const eng = await plan();
    const engines = Object.keys(eng).map((id) => ({ id, label: eng[id].label, configured: !!eng[id].via, via: eng[id].via, model: eng[id].model || null, method: eng[id].method || null, setup: eng[id].setup || null }));
    if (req.method === 'GET' && !q.domain) return L.send(res, 200, { engines, limits: LIMITS, definitions: DEF });
    await L.prime();
    const t = L.tenantOf(req);
    if (!t) return fail(res, 401, 'Sign in required');
    const domain = L.rootOf(req.method === 'GET' ? q.domain : (bodyOf(req) || {}).domain);
    if (!domain || !domainOk(domain)) return fail(res, 400, 'Choose a website first.');
    if (t.kind !== 'main' && !L.domainAllowed(t, domain)) return fail(res, 403, 'This login does not have access to ' + domain + '.', 'not_your_property');
    const idx = (await bget(P(domain) + 'index.json')) || { corpus: null, runs: [] };

    if (req.method === 'GET') {
      if (q.run) { if (!/^[A-Za-z0-9_-]{6,60}$/.test(q.run)) return fail(res, 400, 'Bad run id'); const r = await bget(P(domain) + 'runs/' + q.run + '.json'); return r ? L.send(res, 200, { run: r }) : fail(res, 404, 'Run not found'); }
      return L.send(res, 200, { engines, limits: LIMITS, definitions: DEF, corpus: idx.corpus, runs: idx.runs || [] });
    }
    if (req.method !== 'POST') return fail(res, 405, 'Use GET or POST');
    const b = bodyOf(req);

    if (b.action === 'freeze') {
      const seen = new Set();
      const prompts = (Array.isArray(b.prompts) ? b.prompts : []).map((p) => ({ text: clean(p && p.text, 300), origin: ['observed-search-console', 'observed-semrush-questions', 'suggested', 'manual'].includes(p && p.origin) ? p.origin : 'manual', source: clean(p && p.source, 200) })).filter((p) => p.text && !seen.has(p.text.toLowerCase()) && seen.add(p.text.toLowerCase())).slice(0, LIMITS.prompts);
      if (!prompts.length) return fail(res, 400, 'Add at least one question.');
      const competitors = [...new Set((Array.isArray(b.competitors) ? b.competitors : []).map((c) => L.rootOf(c)).filter((c) => c && domainOk(c) && c !== domain))].slice(0, LIMITS.competitors);
      const locale = /^[a-z]{2}(-[A-Z]{2})?$/.test(b.locale || '') ? b.locale : 'en-US';
      const aliasOk = ALIAS_OK().has(domain);
      const aliases = aliasOk ? (Array.isArray(b.aliases) ? b.aliases : []).map((a) => clean(a, 60)).filter((a) => a.length >= 3).slice(0, 6) : [];
      const core = { schema: CORPUS_SCHEMA, domain, locale, entity: { domain, aliases, match_rule: aliasOk ? 'domain + approved aliases' : 'exact domain' }, competitors, prompts: prompts.map((p, i) => Object.assign({ id: 'q' + String(i + 1).padStart(2, '0') }, p)), surfaces: 'API answers with web search (not consumer apps)', frozen_at: now(), frozen_by: t.kind === 'client' ? 'client:' + t.domains[0] : t.kind };
      const sha256 = sha(JSON.stringify(core));
      const corpus = Object.assign({}, core, { sha256, version: ((idx.corpus && idx.corpus.version) || 0) + 1 });
      await bput(P(domain) + 'corpus-' + sha256.slice(0, 16) + '.json', corpus);
      idx.corpus = corpus; await bput(P(domain) + 'index.json', idx);
      return L.send(res, 200, { corpus });
    }

    const corpus = idx.corpus;
    if (!corpus) return fail(res, 409, 'Freeze a question set first.', 'no_corpus');
    if (b.corpus !== corpus.sha256) return fail(res, 409, 'The question set changed since this run started. Reload and run again.', 'corpus_changed');
    const runId = String(b.run || '');
    if (!/^[A-Za-z0-9_-]{6,60}$/.test(runId)) return fail(res, 400, 'Bad run id');

    if (b.action === 'cell') {
      const p = corpus.prompts.find((x) => x.id === b.prompt); if (!p) return fail(res, 400, 'Unknown question id');
      const e = eng[b.engine]; if (!e) return fail(res, 400, 'Unknown engine');
      const repeat = Math.max(1, Math.min(LIMITS.repeats, parseInt(b.repeat, 10) || 1));
      const cell = { id: runId + ':' + p.id + ':' + b.engine + ':' + repeat, run_id: runId, corpus_sha256: corpus.sha256, prompt_id: p.id, engine: b.engine, repeat, observed_at: now(), surface: 'api', locale: corpus.locale, collection_method: e.method || null, model_requested: e.model || null };
      if (!e.via) { Object.assign(cell, { access: 'not_configured', error: e.setup }); cell.sig = sign(cell); return L.send(res, 200, { cell }); }
      const t0 = Date.now();
      try {
        const r = await RUN[e.via](e, p.text, 50000);
        const text = String(r.text || '');
        const seenC = new Set(); const cites = [];
        (r.urls || []).filter((u) => /^https?:\/\//.test(u.url)).forEach((u) => { const c = canon(u.url); if (seenC.has(c) || cites.length >= 25) return; seenC.add(c); cites.push({ url: String(u.url).slice(0, 600), canonical: c.slice(0, 600), host: srcHost(u), title: clean(u.title, 160) }); });
        const terms = [domain].concat(corpus.entity.aliases || []);
        const inPrompt = (w) => termRe(w).test(p.text);
        const reFor = (w) => (isDomainLike(w) ? domRe(w) : termRe(w));
        const bTerms = terms.filter((w) => isDomainLike(w) || !inPrompt(w));
        const flat = text.replace(/\s+/g, ' ');
        const idxM = bTerms.map((w) => { const m = flat.search(reFor(w)); return m < 0 ? Infinity : m; }).reduce((a, x) => Math.min(a, x), Infinity);
        const brandSrc = cites.filter((c) => onDomain(c.host, domain));
        Object.assign(cell, {
          access: 'ok', model_disclosed: clean(r.model, 120) || null, latency_ms: Date.now() - t0,
          answer_sha256: sha(text), answer: text.slice(0, 12000), answer_chars: text.length, answer_truncated: text.length > 12000,
          citations: cites, distinct_sources: cites.length, brand_sources: brandSrc.length, brand_cited: brandSrc.length > 0,
          brand_mentioned: Number.isFinite(idxM), first_mention_char: Number.isFinite(idxM) ? idxM : null, mention_context: Number.isFinite(idxM) ? flat.slice(Math.max(0, idxM - 120), idxM + 160) : '',
          competitors_mentioned: (corpus.competitors || []).filter((d) => domRe(d).test(text)), competitors_cited: (corpus.competitors || []).filter((d) => cites.some((c) => onDomain(c.host, d))),
          disclosed_search_queries: (r.queries || []).slice(0, 10), consulted_sources: [...new Set((r.consulted || []).map(canon))].slice(0, 25),
          usage: r.usage,
        });
      } catch (err) {
        Object.assign(cell, { access: err.status === 401 || err.status === 403 ? 'blocked' : 'error', error: clean(err.message, 300), latency_ms: Date.now() - t0 });
      }
      try { if (cell.access === 'ok') { const R = require('./_router'); R.record({ t: R.tenantKey(t), mode: 'monitor', tier: 'monitor', model: cell.model_disclosed || cell.model_requested, via: e.via, reason: 'AI visibility monitor', in: (cell.usage && cell.usage.in) || 0, out: (cell.usage && cell.usage.out) || 0, cached: 0, cost: (cell.usage && cell.usage.cost) || 0, estimated: !!(cell.usage && cell.usage.estimated), ms: cell.latency_ms, status: 200 }); await R.flush(); } } catch (e2) { /* usage log is best effort */ }
      cell.sig = sign(cell);
      return L.send(res, 200, { cell });
    }

    if (b.action === 'save') {
      const repeats = Math.max(1, Math.min(LIMITS.repeats, parseInt(b.plan && b.plan.repeats, 10) || 1));
      const engList = [...new Set(((b.plan && b.plan.engines) || []).filter((x) => eng[x]))].slice(0, LIMITS.engines);
      const cells = Array.isArray(b.cells) ? b.cells : [];
      if (!cells.length) return fail(res, 400, 'No answers to save.');
      const ids = new Set(); const good = [];
      for (const c of cells) {
        if (!verify(c)) return fail(res, 400, 'An answer in this run was not captured by this server (signature check failed).', 'bad_signature');
        if (c.run_id !== runId || c.corpus_sha256 !== corpus.sha256 || c.observed_at < corpus.frozen_at) return fail(res, 400, 'An answer does not belong to this run or question set.', 'bad_cell');
        if (ids.has(c.id)) continue; ids.add(c.id); const cc = Object.assign({}, c); delete cc.sig; good.push(cc);
      }
      const planned = corpus.prompts.length * engList.length * repeats;
      const models = {}; good.forEach((c) => { if (c.access === 'ok' && c.model_disclosed) models[c.engine] = c.model_disclosed; });
      const by = {}; engList.forEach((e) => { const l = good.filter((c) => c.engine === e); by[e] = { observed: l.filter((c) => c.access === 'ok').length, attempted: l.length }; });
      const gaps = [];
      engList.forEach((e) => { const l = good.filter((c) => c.engine === e && c.access !== 'ok'); if (l.length) gaps.push({ engine: e, gap_type: l[0].access === 'not_configured' ? 'missing_access' : l[0].access === 'blocked' ? 'access_blocked' : 'collection_error', cells: l.length, detail: l[0].error || '' }); });
      if (good.length < planned) gaps.push({ gap_type: 'incomplete_run', cells: planned - good.length, detail: 'Run stopped before every planned answer was captured.' });
      Object.keys(eng).filter((e) => !engList.includes(e)).forEach((e) => gaps.push({ engine: e, gap_type: 'not_selected', detail: eng[e].via ? 'Engine available but not selected for this run.' : eng[e].setup }));
      gaps.push({ gap_type: 'surface_not_observable', detail: 'Consumer surfaces (ChatGPT app, Google AI Overviews, Google AI Mode, Perplexity app) are not observed; only API answers with web search.' });
      const run = {
        schema: RUN_SCHEMA, id: runId, domain, corpus_sha256: corpus.sha256, corpus_version: corpus.version, corpus_frozen_at: corpus.frozen_at,
        plan: { engines: engList, repeats, planned_cells: planned, confidence: { method: 'wilson', level: 0.95 }, fresh_session: 'every answer is a new single-turn API request', personalization: 'none (API, signed out)' },
        started_at: good.reduce((a, c) => (a && a < c.observed_at ? a : c.observed_at), null), finished_at: now(), saved_by: t.kind === 'client' ? 'client:' + t.domains[0] : t.kind,
        models, by, cells: good, gaps, limitations: ['Answers are sampled from APIs with web search; consumer apps can answer differently.', 'Rates describe this question set only, not all AI search traffic.', 'Changes between runs are observational drift and do not show cause.', 'OpenRouter web search for OpenAI and Gemini models is OpenRouter’s search, not the engine’s own.'],
      };
      run.metrics = score(good, corpus);
      const prevSum = (idx.runs || []).filter((r) => r.corpus_sha256 === corpus.sha256).slice(-1)[0];
      const prev = prevSum ? await bget(P(domain) + 'runs/' + prevSum.id + '.json') : null;
      run.comparison = compare(run, prev);
      run.sha256 = sha(JSON.stringify(run));
      await bput(P(domain) + 'runs/' + runId + '.json', run);
      const fresh = (await bget(P(domain) + 'index.json')) || idx;
      fresh.runs = (fresh.runs || []).filter((r) => r.id !== runId).concat([summary(run)]).slice(-60);
      fresh.corpus = fresh.corpus || corpus;
      await bput(P(domain) + 'index.json', fresh);
      return L.send(res, 200, { run });
    }
    return fail(res, 400, 'Unknown action');
  } catch (e) {
    return fail(res, e.status && e.status < 600 ? e.status : 500, e.message || 'AI visibility monitor failed');
  }
};
module.exports._t = { canon, wilson, score, compare, sign, verify, domRe };
