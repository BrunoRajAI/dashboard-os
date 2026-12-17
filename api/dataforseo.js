// DataForSEO (added 2026-11-11, phase 1 of the Semrush replacement). Server-side only: the login and password come from
// Vercel env DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD and are never sent to the browser.
//   GET  ?status=1                     -> {configured, ok, balance_usd, spent_today_usd, cap_usd} (free DataForSEO call)
//   POST {op, params} [?fresh=1]       -> {op, domain, location, cost_usd, cached, retrievedAt, items, total, summary}
// keyword_gap: mode 'missing' (default) = keywords the competitor ranks for and this site does not; 'shared' = both rank.
// ops: answer_features, llm_mentions (AEO/GEO), domain_overview, ranked_keywords, competitors, keyword_gap, keyword_ideas, questions, serp, backlinks_summary,
//      onpage_start, onpage_summary, onpage_pages.
// Access: params.target (or target1) must be a property this login can see; competitor domains (target2) can be any.
// Cost: every paid answer is cached (24 h; SERP 6 h; on-page results 1 h) and spending is capped per property per UTC
// day (DATAFORSEO_DAILY_CAP_USD, default $1). Location defaults to United States / English (2840 / en).
const crypto = require('crypto');
const L = require('./_lib');
const { orKey } = require('./_orkey');
const E = process.env;
const API = 'https://api.dataforseo.com/v3';
const CAP = () => { const n = Number(E.DATAFORSEO_DAILY_CAP_USD); return Number.isFinite(n) && n >= 0 ? n : 1; };

let blobLib = null;
const blob = () => { if (!E.BLOB_READ_WRITE_TOKEN) return null; try { return (blobLib = blobLib || require('@vercel/blob')); } catch (e) { return null; } };
async function getJ(path) {
  const b = blob(); if (!b) return null;
  try { const r = await b.get(path, { access: 'private', useCache: false }); return r && r.statusCode === 200 && r.stream ? JSON.parse(await new Response(r.stream).text()) : null; } catch (e) { return null; }
}
async function putJ(path, obj) {
  const b = blob(); if (!b) return;
  try { await b.put(path, JSON.stringify(obj), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json', cacheControlMaxAge: 60 }); } catch (e) { /* cache/spend write is best effort */ }
}
const body = (req) => { let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = null; } } return b && typeof b === 'object' ? b : {}; };
const auth = () => 'Basic ' + Buffer.from(E.DATAFORSEO_LOGIN + ':' + E.DATAFORSEO_PASSWORD).toString('base64');
const day = () => new Date().toISOString().slice(0, 10);
const hash = (v) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 32);
const dom = (v) => L.rootOf(String(v || '').trim());
const int = (v, lo, hi, def) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
const kw = (v) => String(v || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 200);

/* ---------- ops: build the DataForSEO request (path, task) and pick the result fields ---------- */
const H = 3600e3;
const OPS = {
  domain_overview: { ttl: 24 * H, path: '/dataforseo_labs/google/domain_rank_overview/live', task: (p, loc) => Object.assign({ target: p.target }, loc) },
  ranked_keywords: { ttl: 24 * H, path: '/dataforseo_labs/google/ranked_keywords/live', task: (p, loc) => Object.assign({ target: p.target, limit: int(p.limit, 10, 1000, 100), order_by: ['ranked_serp_element.serp_item.etv,desc'], load_rank_absolute: true }, loc) },
  competitors: { ttl: 24 * H, path: '/dataforseo_labs/google/competitors_domain/live', task: (p, loc) => Object.assign({ target: p.target, limit: int(p.limit, 5, 100, 20), exclude_top_domains: true }, loc) },
  keyword_gap: { ttl: 24 * H, path: '/dataforseo_labs/google/domain_intersection/live', needs2: true, task: (p, loc) => Object.assign(p.mode === 'shared' ? { target1: p.target, target2: p.target2, intersections: true } : { target1: p.target2, target2: p.target, intersections: false }, { limit: int(p.limit, 10, 1000, 100), order_by: ['keyword_data.keyword_info.search_volume,desc'] }, loc) },
  keyword_ideas: { ttl: 24 * H, path: '/dataforseo_labs/google/keyword_suggestions/live', needsKw: true, task: (p, loc) => Object.assign({ keyword: kw(p.keyword), limit: int(p.limit, 10, 1000, 100), include_seed_keyword: true }, loc) },
  questions: { ttl: 24 * H, path: '/dataforseo_labs/google/keyword_suggestions/live', needsKw: true, task: (p, loc) => Object.assign({ keyword: kw(p.keyword), limit: int(p.limit, 10, 1000, 100), filters: [['keyword', 'regex', '^(who|what|when|where|why|how|which|can|does|do|is|are|should|will)\\b']] }, loc) },
  // AEO/GEO: keywords where this site holds a featured snippet or is cited in Google's AI Overview (DataForSEO Labs item types)
  answer_features: { ttl: 24 * H, path: '/dataforseo_labs/google/ranked_keywords/live', task: (p, loc) => Object.assign({ target: p.target, item_types: ['featured_snippet', 'ai_overview_reference'], limit: int(p.limit, 10, 1000, 500), order_by: ['keyword_data.keyword_info.search_volume,desc'] }, loc) },
  // GEO: questions where AI answers (Google AI Overview / ChatGPT) mention this domain (DataForSEO AI Optimization, LLM Mentions)
  llm_mentions: { ttl: 24 * H, path: '/ai_optimization/llm_mentions/search/live', task: (p, loc) => Object.assign({ target: [p.brand ? { keyword: p.brand, search_scope: ['answer'] } : { domain: p.target, include_subdomains: true }], platform: p.platform === 'chat_gpt' ? 'chat_gpt' : 'google', limit: int(p.limit, 10, 1000, 100) }, loc) },
  // GEO: ask one AI assistant a question (web search on) and check whether its answer names or cites this domain
  llm_response: { ttl: 24 * H, needsPrompt: true, path: (p) => '/ai_optimization/' + p.platform + '/llm_responses/live', prep: async (p) => { p.model = await pickModel(p.platform); return p.model ? null : 'No ' + p.platform + ' model is available from DataForSEO.'; }, task: (p) => Object.assign({ user_prompt: p.prompt, model_name: p.model, web_search: true, max_output_tokens: 600 }, p.platform === 'chat_gpt' ? { web_search_country_iso_code: 'US' } : {}) },
  serp: { ttl: 6 * H, path: '/serp/google/organic/live/advanced', needsKw: true, task: (p, loc) => Object.assign({ keyword: kw(p.keyword), depth: int(p.depth, 10, 100, 20), load_async_ai_overview: true }, loc) },
  backlinks_summary: { ttl: 24 * H, path: '/backlinks/summary/live', noLoc: true, task: (p) => ({ target: p.target, include_subdomains: true }) },
  onpage_start: { ttl: 0, path: '/on_page/task_post', noLoc: true, task: (p) => ({ target: p.target, max_crawl_pages: int(p.max_pages, 10, 500, 100), load_resources: false, enable_javascript: false }) },
  onpage_summary: { ttl: H, path: (p) => '/on_page/summary/' + encodeURIComponent(p.task_id), get: true, needsTask: true },
  onpage_pages: { ttl: H, path: '/on_page/pages', noLoc: true, needsTask: true, task: (p) => ({ id: p.task_id, limit: int(p.limit, 10, 1000, 100) }) },
};

const PLATFORMS = ['chat_gpt', 'claude', 'gemini', 'perplexity'];
const MODELS = {}; // platform -> {name, at}
// cheapest web-search model the platform lists (free models endpoint), re-read every 12 h
async function pickModel(platform) {
  const m = MODELS[platform]; if (m && Date.now() - m.at < 12 * H) return m.name;
  const r = await dfs('/ai_optimization/' + platform + '/llm_responses/models', null, true);
  const list = r.task ? (r.task.result || []) : []; const web = list.filter((x) => x && x.model_name && x.web_search_supported && !x.reasoning);
  const pick = web.find((x) => /mini|nano|haiku|flash|^sonar$/i.test(x.model_name)) || web[0] || list.find((x) => x && x.model_name);
  if (pick) MODELS[platform] = { name: pick.model_name, at: Date.now() };
  return pick ? pick.model_name : null;
}
async function dfs(path, task, get) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 50000);
  try {
    const r = await fetch(API + path, { method: get ? 'GET' : 'POST', signal: ctrl.signal, headers: Object.assign({ authorization: auth() }, get ? {} : { 'content-type': 'application/json' }), body: get ? undefined : JSON.stringify([task]) });
    const j = await r.json().catch(() => null);
    if (r.status === 401 || (j && j.status_code === 40100)) return { error: 'DataForSEO rejected the login. Check DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD in Vercel (the API password, not the account password).', code: 'dfs_auth', status: 400 };
    if (r.status === 402 || (j && (j.status_code === 40200 || j.status_code === 40210))) { console.warn(JSON.stringify({ evt: 'dataforseo_error', path, code: 402, message: j && j.status_message })); return { error: 'The DataForSEO account balance is used up (HTTP 402' + (j && j.status_message ? ': ' + String(j.status_message).slice(0, 160) : '') + '). Add funds in the DataForSEO dashboard (Billing); saved answers still load.', code: 'dfs_balance', status: 402 }; }
    if (!r.ok || !j) return { error: 'DataForSEO returned HTTP ' + r.status + (j && j.status_message ? ': ' + String(j.status_message).slice(0, 160) : '') + '.', code: 'dfs_error', status: 502 };
    const tk = (j.tasks || [])[0] || {};
    const cost = Number(j.cost || tk.cost || 0) || 0;
    if (j.status_code >= 40000 || tk.status_code >= 40000) {
      const sc = tk.status_code >= 40000 ? tk.status_code : j.status_code; const msg = String(tk.status_message || j.status_message || '').slice(0, 200);
      console.warn(JSON.stringify({ evt: 'dataforseo_error', path, code: sc, message: msg }));
      if (sc === 40200 || sc === 40210) return { error: 'The DataForSEO account balance is too low for this request: ' + msg, code: 'dfs_balance', status: 402, cost };
      if (sc === 40204) return { error: 'This DataForSEO account does not have access to this API yet (Backlinks and AI Optimization are enabled separately in the DataForSEO dashboard): ' + msg, code: 'dfs_no_access', status: 403, cost };
      return { error: 'DataForSEO: ' + msg + ' (' + sc + ')', code: 'dfs_error', status: 400, cost };
    }
    return { task: tk, cost };
  } catch (e) {
    return { error: e.name === 'AbortError' ? 'DataForSEO did not answer within 50 seconds.' : 'Could not reach DataForSEO: ' + e.message, code: 'dfs_unreachable', status: 502 };
  } finally { clearTimeout(t); }
}

// shortcut: spend is read-modify-written without a lock, so two calls at the same moment can overshoot the cap by one request; fine at this traffic, use ETag writes if many people query at once
async function spent(d) { const s = await getJ('dataforseo/spend/' + day() + '.json'); return (s && s[d]) || 0; }
async function addSpend(d, usd) {
  if (!(usd > 0)) return; const p = 'dataforseo/spend/' + day() + '.json';
  const s = (await getJ(p)) || {}; s[d] = Math.round(((s[d] || 0) + usd) * 1e6) / 1e6; await putJ(p, s);
}

function shape(op, tk) {
  const res = (tk.result || [])[0] || {};
  if (op === 'onpage_start') return { task_id: tk.id, note: 'Crawl started. Ask for onpage_summary with this task_id in a few minutes.' };
  if (op === 'domain_overview') { const it = (res.items || [])[0] || {}; return { summary: { organic: it.metrics && it.metrics.organic, paid: it.metrics && it.metrics.paid } }; }
  if (op === 'backlinks_summary' || op === 'onpage_summary') return { summary: res };
  if (op === 'llm_response') {
    const items = res.items || []; const texts = []; const srcs = [];
    const walk = (v) => { if (!v || typeof v !== 'object') return; if (Array.isArray(v)) return v.forEach(walk); if (typeof v.url === 'string' && /^https?:/i.test(v.url)) srcs.push({ url: v.url, title: v.title || null }); Object.values(v).forEach(walk); };
    items.forEach((it) => { if (it.type === 'message') (it.sections || []).forEach((sc) => { if (sc.type === 'text' && sc.text) texts.push(sc.text); }); });
    walk(res); const seen = new Set(); const sources = srcs.filter((x) => !seen.has(x.url) && seen.add(x.url));
    return { model: res.model_name, text: texts.join('\n').slice(0, 4000), sources: sources.slice(0, 40), money_spent: res.money_spent };
  }
  if (op === 'serp') {
    // Google AI Overview: its text and every reference URL (nested items carry their own references)
    const ao = (res.items || []).find((x) => x.type === 'ai_overview'); let ai_overview = null;
    if (ao) { const txt = [], refs = []; const walk = (v) => { if (!v || typeof v !== 'object') return; if (Array.isArray(v)) return v.forEach(walk); if (typeof v.text === 'string' && v.type !== 'ai_overview_reference') txt.push(v.text); if (typeof v.url === 'string' && /^https?:/i.test(v.url)) refs.push({ url: v.url, title: v.title || null }); Object.keys(v).forEach((k) => { if (k !== 'text') walk(v[k]); }); }; walk(ao); const seen = new Set();
      ai_overview = { text: (ao.markdown || txt.join('\n')).slice(0, 4000), sources: refs.filter((x) => !seen.has(x.url) && seen.add(x.url)).slice(0, 40) }; }
    return { total: res.items_count, ai_overview, items: (res.items || []).map((x) => ({ type: x.type, rank: x.rank_absolute, domain: x.domain, url: x.url, title: x.title })), summary: { item_types: res.item_types, se_results_count: res.se_results_count } };
  }
  return { total: res.total_count != null ? res.total_count : (res.items || []).length, items: res.items || [] };
}


// OpenRouter fallback for llm_response when DataForSEO cannot answer (no access, bad field, cap used up). Same rules as
// ai-monitor.js: providers that do not collect prompts, web search through OpenRouter (not the assistant's own search).
const ORB = (E.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
const ORPREF = { chat_gpt: [['openai/gpt-4o-mini-search-preview', 'openai/gpt-4.1-mini', 'openai/gpt-4o-mini'], /^openai\/gpt-[\d.]+-mini$/], claude: [['anthropic/claude-haiku-4.5', 'anthropic/claude-3.5-haiku'], /^anthropic\/claude-[\w.-]*haiku/], gemini: [['google/gemini-2.5-flash', 'google/gemini-2.0-flash-001'], /^google\/gemini-[\d.]+-flash$/], perplexity: [['perplexity/sonar'], /^perplexity\/sonar$/] };
let ORM = { at: 0, ids: [] };
async function orAsk(platform, prompt) {
  const k = await orKey(); if (!k) return { error: 'OpenRouter fallback is not set up (save the OpenRouter key in the master dashboard).' };
  if (!ORM.at || Date.now() - ORM.at > 3600000) { try { const r = await fetch(ORB + '/models'); const j = await r.json(); ORM = { at: Date.now(), ids: (j.data || []).map((m) => m.id) }; } catch (e) { /* keep old list */ } }
  const [prefs, re] = ORPREF[platform]; const base = prefs.find((x) => ORM.ids.includes(x)) || ORM.ids.filter((x) => re.test(x)).sort().reverse()[0];
  if (!base) return { error: 'No ' + platform + ' model is available on OpenRouter right now.' };
  const model = /search|sonar/.test(base) ? base : base + ':online';
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 50000);
  try {
    const r = await fetch(ORB + '/chat/completions', { method: 'POST', signal: ctrl.signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + k, 'X-Title': 'Dashboard OS AI mentions' },
      body: JSON.stringify({ model, max_tokens: 900, usage: { include: true }, provider: { data_collection: 'deny', allow_fallbacks: true }, messages: [{ role: 'system', content: 'Answer the way a helpful AI assistant would for a member of the public. Search the web and name specific companies, brands or websites where relevant, and cite your sources.' }, { role: 'user', content: prompt }] }) });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) return { error: 'OpenRouter: ' + String((j && j.error && (j.error.message || j.error)) || 'HTTP ' + r.status).slice(0, 200) };
    const m = (j.choices && j.choices[0] && j.choices[0].message) || {}; const seen = new Set();
    const sources = [].concat((m.annotations || []).map((a) => a.url_citation || a).filter((a) => a && a.url).map((a) => ({ url: a.url, title: a.title || null })), (j.citations || []).map((u) => ({ url: u, title: null })))
      .filter((x) => /^https?:/i.test(x.url) && !seen.has(x.url) && seen.add(x.url));
    return { model: j.model || model, text: String(m.content || '').slice(0, 4000), sources: sources.slice(0, 40), cost: (j.usage && j.usage.cost) || 0 };
  } catch (e) { return { error: e.name === 'AbortError' ? 'OpenRouter did not answer within 50 seconds.' : 'Could not reach OpenRouter: ' + e.message }; } finally { clearTimeout(t); }
}

module.exports = require('./_audit').wrap(async (req, res) => {
  if (!E.DASHBOARD_PASSWORD) return L.notConfigured(res);
  await L.prime();
  const login = L.tenantOf(req);
  if (!login) return L.send(res, 401, { error: 'Sign in required' });
  const configured = !!(E.DATAFORSEO_LOGIN && E.DATAFORSEO_PASSWORD);
  const q = req.query || {};
  if (req.method === 'GET' && q.status) {
    if (!configured) return L.send(res, 200, { configured: false, ok: false, error: 'Add DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in Vercel, then redeploy.' });
    const d = dom(q.domain || req.headers['x-seoos-property'] || (login.domains.length === 1 ? login.domains[0] : ''));
    const r = await dfs('/appendix/user_data', null, true);
    const info = r.task ? ((r.task.result || [])[0] || {}) : {};
    return L.send(res, 200, { configured: true, ok: !r.error, error: r.error, code: r.code, balance_usd: info.money ? info.money.balance : null, cap_usd: CAP(), domain: d && L.domainAllowed(login, d) ? d : null, spent_today_usd: d && L.domainAllowed(login, d) ? await spent(d) : null });
  }
  if (req.method !== 'POST') return L.send(res, 405, { error: 'Use POST {op, params} or GET ?status=1' });
  if (!configured) return L.send(res, 503, { error: 'DataForSEO is not set up: add DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in Vercel.', code: 'dfs_not_configured' });
  const b = body(req); const op = String(b.op || ''); const O = OPS[op]; const p0 = b.params && typeof b.params === 'object' ? b.params : {};
  if (!O) return L.send(res, 400, { error: 'Unknown op. Use one of: ' + Object.keys(OPS).join(', ') });
  const d = dom(p0.target || p0.target1 || req.headers['x-seoos-property'] || (login.domains.length === 1 ? login.domains[0] : ''));
  if (!d || !L.domainAllowed(login, d)) return L.send(res, 403, { error: 'Choose one of this login\u2019s properties first.', code: 'dfs_no_property' });
  const p = Object.assign({}, p0, { target: d });
  if (O.needs2) { p.target2 = dom(p0.target2); if (!p.target2) return L.send(res, 400, { error: 'keyword_gap needs params.target2 (a competitor domain).' }); }
  if (O.needsKw && !kw(p0.keyword)) return L.send(res, 400, { error: op + ' needs params.keyword.' });
  if (O.needsPrompt) { p.prompt = String(p0.prompt || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 500); p.platform = PLATFORMS.includes(p0.platform) ? p0.platform : ''; if (!p.prompt || !p.platform) return L.send(res, 400, { error: op + ' needs params.prompt and params.platform (' + PLATFORMS.join(', ') + ').' }); }
  if (O.needsTask && !/^[0-9a-z-]{8,80}$/i.test(String(p0.task_id || ''))) return L.send(res, 400, { error: op + ' needs the task_id returned by onpage_start.' });
  const loc = O.noLoc ? {} : { location_code: int(p0.location_code, 1, 99999999, 2840), language_code: /^[a-z]{2}(-[a-z]{2,4})?$/i.test(String(p0.language_code || '')) ? String(p0.language_code) : 'en' };
  if (O.prep && !O.noLoc) Object.keys(loc).forEach((k) => delete loc[k]);
  const viaOR = async (why) => { // llm_response only: answer through OpenRouter when DataForSEO cannot
    const o = await orAsk(p.platform, p.prompt); if (o.error) return L.send(res, 502, { error: why + ' OpenRouter fallback also failed: ' + o.error, code: 'llm_failed' });
    const out = { op, domain: d, via: 'openrouter', fallback_reason: why, source: 'OpenRouter (fallback, OpenRouter web search)', model: o.model, text: o.text, sources: o.sources, cost_usd: 0, openrouter_cost_usd: o.cost, retrievedAt: new Date().toISOString(), cached: false };
    await putJ(ckOR, out); return L.send(res, 200, out);
  };
  const ckOR = 'dataforseo/cache/' + d + '/llm_response-or-' + hash([p.platform, p.prompt]) + '.json';
  if (op === 'llm_response' && q.fresh !== '1') { const c = await getJ(ckOR); if (c && Date.now() - Date.parse(c.retrievedAt) < O.ttl) return L.send(res, 200, Object.assign({}, c, { cached: true })); }
  if (O.prep) { const e = await O.prep(p); if (e) return op === 'llm_response' ? viaOR(e) : L.send(res, 502, { error: e, code: 'dfs_error' }); }
  const task = O.task ? O.task(p, loc) : null;
  const path = typeof O.path === 'function' ? O.path(p) : O.path;
  const ck = 'dataforseo/cache/' + d + '/' + op + '-' + hash([path, task]) + '.json';
  if (O.ttl && q.fresh !== '1') { const c = await getJ(ck); if (c && Date.now() - Date.parse(c.retrievedAt) < O.ttl) return L.send(res, 200, Object.assign({}, c, { cached: true })); }
  const used = await spent(d); const cap = CAP();
  if (used >= cap && op === 'llm_response') return viaOR('Today\u2019s DataForSEO limit is used up.');
  if (used >= cap) return L.send(res, 429, { error: 'Today\u2019s DataForSEO limit of $' + cap.toFixed(2) + ' for ' + d + ' is used up ($' + used.toFixed(4) + '). It resets at UTC midnight; saved answers still load.', code: 'dfs_cap', spent_today_usd: used, cap_usd: cap });
  let r = await dfs(path, task, O.get);
  if (r.cost) await addSpend(d, r.cost);
  if (r.error && op === 'llm_response') return viaOR(r.error);
  // ChatGPT answers often name the brand without the domain: when the domain finds nothing, search the brand name in answers once
  const brand = d.split('.')[0];
  if (!r.error && op === 'llm_mentions' && !((r.task.result || [])[0] || {}).total_count && brand.length > 3) {
    const r2 = await dfs(path, O.task(Object.assign({}, p, { brand }), loc)); if (r2.cost) await addSpend(d, r2.cost); if (!r2.error) r = Object.assign(r2, { cost: (r.cost || 0) + (r2.cost || 0), matched: 'brand name "' + brand + '" in the answer text' });
  }
  if (op === 'llm_mentions') console.log(JSON.stringify({ evt: 'dataforseo_mentions', platform: p.platform, total: r.task ? ((r.task.result || [])[0] || {}).total_count : null, matched: r.matched || 'domain', error: r.error || null }));
  if (r.error) return L.send(res, r.status || 502, { error: r.error, code: r.code, cost_usd: r.cost || 0 });
  const out = Object.assign({ op, domain: d, location: loc.location_code ? loc : null, source: 'DataForSEO (third-party estimates)', cost_usd: r.cost, retrievedAt: new Date().toISOString(), cached: false, spent_today_usd: Math.round((used + r.cost) * 1e6) / 1e6, cap_usd: cap, matched: r.matched || null }, shape(op, r.task));
  if (O.ttl) await putJ(ck, out);
  return L.send(res, 200, out);
});
module.exports.OPS = OPS;
