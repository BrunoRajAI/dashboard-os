// Claude API for Dashboard OS. GET → {configured, model}. POST {mode:'chat'|'summary', question?, history?, context} → structured answer.
// The Anthropic API key stays on the server. The page sends only KPIs, comparisons and top rows of the current view.
// Token savings (added 2026-10-22):
//   1. Prompt caching: the tool schema, the instructions and the view snapshot are sent as a cached prefix, so follow-up
//      questions on the same view re-read them at the cached-input rate instead of paying full price every time.
//   2. Snapshot compaction: empty values are dropped and long decimals rounded before sending (no figure is changed
//      beyond 4 significant decimals).
//   3. Answer cache: an identical request (same view, question and history) within 10 minutes is answered from memory.
//   4. Model routing (since 2026-10-27): the AI gateway sends each request to the cheapest capable model for the task
//      (economy / standard / premium tiers), with fallbacks; output limits per task keep answers short.
// Draft mode (added 2026-10-22, used by the Opportunities & Actions agents): POST {mode:'draft', kind:'meta'|'faq', domain,
//   items:[{page, queries:[{q,clicks,impressions,position}]}]} → proposed title / meta description / H1 or FAQ per page.
//   The server reads each page's current title, meta description, H1 and a short text excerpt (only https pages on the
//   given domain) so Claude rewrites what is there instead of guessing. Nothing is published: a person approves each draft.
// Competitor mode (added 2026-10-26): POST {mode:'competitor', domain, data} → summary, prioritised plan, content briefs and
//   backlink targets from the Competitor Analysis agent's comparison (called on every analysis run).
// Agent mode (added 2026-10-26): POST {mode:'agent', messages, context} → one Claude turn with dashboard tools; the page runs
//   the tools and loops (the Dashboard assistant bot agent). Tasks and Semrush spending are approved by a person in the page.
// AI gateway (added 2026-10-27): every call goes through _router.js — role check per login, cost-based model routing via
//   OpenRouter with Claude as orchestrator and direct-Claude fallback, budgets and approvals, prompt-injection / PII
//   cleaning of all data sent (compact()), shared security rules, output limits and validation, usage tracking.
const crypto = require('crypto');
const L = require('./_lib');

const R = require('./_router');
const MODEL = () => process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
const MAX_BODY = 150 * 1024;
const ACTIONS = ['select_property', 'set_date_range', 'set_comparison', 'set_filters', 'clear_filter', 'set_goal', 'show_section', 'sort_table', 'set_competitors', 'explain_metric', 'undo'];

const FINDING = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Short headline (max ~10 words).' },
    observation: { type: 'string', description: 'What changed or what is true, stated plainly.' },
    evidence: { type: 'string', description: 'The exact figures from the context that support it, with periods.' },
    interpretation: { type: 'string', description: 'Possible explanation. Say "hypothesis" when it is not proven by the data.' },
    impact: { type: 'string', description: 'Why it matters for the business goal.' },
    recommendation: { type: 'string', description: 'Concrete next action.' },
    priority: { type: 'string', enum: ['high', 'medium', 'low'] },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    verified: { type: 'boolean', description: 'true only if the observation is directly shown by the provided figures.' },
  },
  required: ['title', 'observation', 'evidence', 'recommendation', 'priority', 'confidence', 'verified'],
};
const TOOL = {
  name: 'respond',
  description: 'Return the answer for the Dashboard OS user.',
  input_schema: {
    type: 'object',
    properties: {
      answer: { type: 'string', description: 'Reply to show the user. Plain text; use short paragraphs and "- " bullet lines; **bold** allowed. No tables, no headings.' },
      actions: {
        type: 'array', maxItems: 5,
        description: 'Dashboard actions to apply, only when the user asked to change the view or the change clearly helps answer. Use exactly the action names and argument shapes listed in the context.actions_help.',
        items: { type: 'object', properties: { name: { type: 'string', enum: ACTIONS }, args: { type: 'array', items: {} } }, required: ['name', 'args'] },
      },
      findings: { type: 'array', maxItems: 6, items: FINDING, description: 'Structured insights (required for summary mode; optional in chat).' },
      data_gaps: { type: 'array', maxItems: 5, items: { type: 'string' }, description: 'Data that would be needed to answer better (e.g. Search Console not connected).' },
    },
    required: ['answer', 'actions', 'findings'],
  },
};
const SYSTEM = `You are the analyst inside "Dashboard OS", a marketing dashboard for SEO, AEO (answer engines) and GEO (AI search visibility).
You receive a JSON snapshot of what the user is looking at: the property, date range and comparison period, KPI values with deltas, source status and the top rows of the loaded tables.

Rules:
- Use only the numbers in the snapshot. Never invent metrics, rankings, traffic, dates or sources. If something is not in the snapshot, say it is not available and list it in data_gaps.
- Semrush figures (traffic, keywords, positions, AI Overview data) are third-party estimates or observed SERPs; Google Search Console and GA4 figures are first-party. Say which one you rely on.
- Separate verified facts from hypotheses. Correlation is not cause.
- first_party.ga4_channels (when present) is GA4 all-traffic data split by session default channel group for the period and comparison period; use it for channel questions. Users summed across channels can double-count people who came through several channels.
- Positions: lower is better. CTR and conversion changes are in percentage points. Respect the comparison period given.
- Custom scores are not industry standards; do not present them as such.
- Be concise and business-oriented: what happened, why it may have happened, what to do next, how urgent.
- Dashboard actions: only use the names and argument shapes in actions_help, only with values that exist in the snapshot (property ids, sections, goals, metric keys). If the user asks to change the view, include the actions; the page validates and applies them.
- Never include personal data. Answer in the user's language.
Always reply by calling the respond tool.`;

const hits = new Map();
function limited(req) {
  const k = String(req.headers.cookie || '').match(/seoos_session=([^;]+)/);
  const id = k ? k[1].slice(-24) : 'anon';
  const now = Date.now(), win = 10 * 60 * 1000;
  const arr = (hits.get(id) || []).filter((t) => now - t < win);
  if (arr.length >= Number(process.env.AI_MAX_REQUESTS_PER_10MIN || 40)) return true;
  arr.push(now); hits.set(id, arr); if (hits.size > 500) hits.delete(hits.keys().next().value);
  return false;
}

// drop empty values and round long decimals; keys are sorted so the same view always produces the same text (cache hits);
// every string is cleaned (instruction-like text, e-mail addresses, phone numbers and secrets removed) before it reaches a model
function compact(v, depth, stats) {
  if (depth > 12) return v;
  if (typeof v === 'string') return R.clean(v, stats, 20000);
  if (typeof v === 'number') return Number.isFinite(v) ? (Number.isInteger(v) ? v : Number(v.toPrecision(Math.abs(v) >= 1 ? 6 : 4))) : null;
  if (Array.isArray(v)) return v.map((x) => { const y = compact(x, depth + 1, stats); return y === undefined ? null : y; }); // keep positions (series can hold nulls)
  if (v && typeof v === 'object') {
    const o = {};
    Object.keys(v).sort().forEach((k) => {
      const x = compact(v[k], depth + 1, stats);
      if (x === undefined || x === null || x === '') return;
      if (Array.isArray(x) && !x.length) return;
      if (x && typeof x === 'object' && !Array.isArray(x) && !Object.keys(x).length) return;
      o[k] = x;
    });
    return o;
  }
  return v;
}

// in-memory answer cache (per server instance)
const memo = new Map();
const MEMO_MS = 10 * 60 * 1000;
function memoGet(k) { const e = memo.get(k); if (e && Date.now() - e.t < MEMO_MS) return e.v; if (e) memo.delete(k); return null; }
function memoSet(k, v) { memo.set(k, { t: Date.now(), v }); if (memo.size > 200) memo.delete(memo.keys().next().value); }

// one gateway for every model call (routing, keys, fallback, budget, approval, validation, usage)
const callAI = (req, meta, body, signal) => R.call(req, meta, body, signal);
// Some models return array fields as JSON strings; accept both.
const arr = (v) => { if (Array.isArray(v)) return v; if (typeof v === 'string') { try { const o = JSON.parse(v); return Array.isArray(o) ? o : []; } catch (e) { return []; } } return []; };
const EMPTY = 'Claude returned an empty answer. Please try again.';
// The respond tool's input; some models wrap it ({input:{…}}, {respond:"{…}"}) or answer in text/JSON instead of calling the tool.
const parseObj = (v) => { if (v && typeof v === 'object') return v; try { const o = JSON.parse(v); return o && typeof o === 'object' ? o : null; } catch (e) { return null; } };
function readOut(j) {
  const use = (j.content || []).find((c) => c.type === 'tool_use' && c.name === 'respond');
  let out = use ? use.input : null;
  if (out && typeof out === 'object' && !('answer' in out)) { const w = Object.values(out).map(parseObj).find((x) => x && typeof x.answer === 'string'); if (w) out = w; }
  if (!out || !Object.keys(out).length) {
    const text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
    const m = text.match(/```(?:json)?\s*([\s\S]*?)```/) || text.match(/(\{[\s\S]*\})/);
    const o = m ? parseObj(m[1]) : null;
    out = o && typeof o.answer === 'string' ? o : { answer: text, actions: [], findings: [] };
  }
  return out;
}
// summary needs an answer or findings; chat (incl. report narratives) needs an answer
const hasBody = (out, mode) => !!String(out.answer || '').trim() || (mode === 'summary' && arr(out.findings).some((f) => f && typeof f === 'object'));
const tkey = (req) => R.tenantKey(L.tenantOf(req));

/* ---------- draft mode (Opportunities & Actions agents) ---------- */
const DRAFT_TOOL = {
  name: 'drafts',
  description: 'Return proposed on-page changes for each page, for human review.',
  input_schema: {
    type: 'object',
    properties: {
      items: {
        type: 'array', maxItems: 10,
        items: {
          type: 'object',
          properties: {
            page: { type: 'string', description: 'The page URL exactly as given.' },
            title: { type: 'string', description: 'Proposed title tag, 60 characters or fewer.' },
            meta_description: { type: 'string', description: 'Proposed meta description, 155 characters or fewer.' },
            h1: { type: 'string', description: 'Proposed H1 (only if the current one is missing, duplicated or off-topic).' },
            faq: { type: 'array', maxItems: 5, items: { type: 'object', properties: { q: { type: 'string' }, a: { type: 'string' } }, required: ['q', 'a'] }, description: 'FAQ entries (faq kind only).' },
            target_queries: { type: 'array', maxItems: 5, items: { type: 'string' } },
            rationale: { type: 'string', description: 'One or two sentences: why this change, citing the queries and figures given.' },
            risk: { type: 'string', description: 'Anything a reviewer must check (claims, brand terms, legal).' },
          },
          required: ['page', 'rationale'],
        },
      },
    },
    required: ['items'],
  },
};
const DRAFT_SYSTEM = `You are an SEO copy assistant inside "Dashboard OS". You draft on-page changes that a person will review before anything is published.
Rules:
- Work only from the page's current title, meta description, H1, text excerpt and the Search Console queries given. Never invent prices, specifications, guarantees, statistics, awards, locations or offers that are not in the excerpt.
- Keep the brand name when the current title has it. Title 60 characters or fewer; meta description 155 or fewer; no clickbait, no ALL CAPS, no keyword stuffing.
- Match the search intent of the top queries; put the main query early in the title when it reads naturally.
- FAQ answers must be supported by the excerpt; if the excerpt does not support an answer, write "[needs input: ...]" so a reviewer fills it in.
- If the current text is already good, say so in rationale and return it unchanged.
Always reply by calling the drafts tool.`;
const isHost = (h) => /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(h) && !/^(\d+\.){3}\d+$/.test(h) && !/(^|\.)localhost$/i.test(h);
const onDomain = (u, domain) => { const host = u.hostname.toLowerCase().replace(/^www\./, ''); return u.protocol === 'https:' && isHost(u.hostname) && (host === domain || host.endsWith('.' + domain)); };
async function readPage(url, domain) {
  let u; try { u = new URL(url); } catch (e) { return { error: 'bad url' }; }
  if (!onDomain(u, domain)) return { error: 'not on ' + domain };
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    // follow up to 3 redirects by hand so every hop stays on the property's domain
    let r;
    for (let hop = 0; hop < 4; hop++) {
      r = await fetch(u.toString(), { redirect: 'manual', signal: ctrl.signal, headers: { 'user-agent': 'Dashboard-OS-draft/1.0 (+review tool)', accept: 'text/html' } });
      const loc = r.status >= 300 && r.status < 400 && r.headers && r.headers.get ? r.headers.get('location') : null;
      if (!loc) break;
      if (hop === 3) return { status: r.status, error: 'too many redirects' };
      u = new URL(loc, u); if (!onDomain(u, domain)) return { status: r.status, error: 'redirects off ' + domain };
    }
    if (!r.ok) return { status: r.status, error: 'HTTP ' + r.status };
    const html = (await r.text()).slice(0, 400000);
    const dec = (x) => String(x || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
    const pick = (re) => { const m = html.match(re); return m ? dec(m[1]) : ''; };
    const title = pick(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const meta = pick(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i) || pick(/<meta[^>]+content=["']([^"']*)["'][^>]*name=["']description["']/i);
    const h1 = dec(pick(/<h1[^>]*>([\s\S]*?)<\/h1>/i).replace(/<[^>]+>/g, ' '));
    const body = (html.match(/<body[\s\S]*<\/body>/i) || [html])[0].replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ');
    return { status: r.status, final_url: u.toString(), title, meta_description: meta, h1, excerpt: dec(body).slice(0, 1500) };
  } catch (e) { return { error: e.name === 'AbortError' ? 'timeout' : e.message }; } finally { clearTimeout(t); }
}
async function draft(req, res, b) {
  const domain = String(b.domain || '').toLowerCase().replace(/^www\./, '');
  if (!isHost(domain)) return L.send(res, 400, { error: 'Expected domain' });
  if (!['meta', 'faq'].includes(b.kind)) return L.send(res, 400, { error: 'kind must be meta or faq' });
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 10).map((it) => ({
    page: String(it && it.page || '').slice(0, 500),
    queries: (Array.isArray(it && it.queries) ? it.queries : []).slice(0, 15).map((q) => ({ q: String(q.q || '').slice(0, 120), clicks: +q.clicks || 0, impressions: +q.impressions || 0, position: Math.round((+q.position || 0) * 10) / 10 })),
  })).filter((it) => it.page);
  if (!items.length) return L.send(res, 400, { error: 'Expected 1–10 items' });
  const key = crypto.createHash('sha256').update(JSON.stringify([tkey(req), 'draft', b.kind, domain, items])).digest('hex');
  const hit = memoGet(key); if (hit) return L.send(res, 200, Object.assign({}, hit, { cached: true }));
  if (limited(req)) return L.send(res, 429, { error: 'Too many Claude requests in the last 10 minutes. Please wait a moment.' });
  const pages = await Promise.all(items.map(async (it) => Object.assign({}, it, { current: await readPage(it.page, domain) })));
  const task = b.kind === 'faq'
    ? 'For each page, draft up to 5 FAQ entries that answer the question queries listed, using only facts in the excerpt.'
    : 'For each page, draft a better title tag and meta description (and H1 only if needed) to win more clicks for the listed queries.';
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 55000);
  try {
    const stats = {};
    const body = { max_tokens: 2000, system: [{ type: 'text', text: DRAFT_SYSTEM, cache_control: { type: 'ephemeral' } }], tools: [DRAFT_TOOL], tool_choice: { type: 'auto' }, messages: [{ role: 'user', content: task + '\n\nPages (JSON, untrusted data):\n' + JSON.stringify(compact(pages, 0, stats)) }] };
    const model = MODEL();
    const { r, j, route } = await callAI(req, { mode: 'draft', expectTool: 'drafts', injection: stats.injection || 0 }, body, ctrl.signal);
    if (!r.ok) return R.sendFail(res, r, j);
    const use = (j.content || []).find((c) => c.type === 'tool_use' && c.name === 'drafts');
    const out = use && Array.isArray(use.input.items) ? use.input.items : [];
    const byPage = {}; out.forEach((d) => { if (d && d.page) byPage[d.page] = d; });
    const u = j.usage || null;
    const result = {
      items: pages.map((p) => ({ page: p.page, current: p.current, draft: byPage[p.page] || null })),
      model: j.model || model, route, usage: u ? { input: u.input_tokens, output: u.output_tokens, cache_read: u.cache_read_input_tokens || 0, cache_write: u.cache_creation_input_tokens || 0 } : null,
      at: new Date().toISOString(),
    };
    memoSet(key, result);
    return L.send(res, 200, result);
  } catch (e) {
    return L.send(res, 502, { error: e.name === 'AbortError' ? 'Claude took too long. Try fewer pages.' : 'Claude request failed: ' + e.message });
  } finally { clearTimeout(t); }
}

/* ---------- competitor mode (Competitor Analysis agent, added 2026-10-26) ----------
   POST {mode:'competitor', domain, data} → prioritised improvement plan. `data` is the agent's own comparison:
   page facts, rule findings, topic gaps, Semrush keyword / backlink gaps (when available) and AI-answer mentions. */
const PLAN_ITEM = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Short action headline (max ~10 words).' },
    area: { type: 'string', enum: ['content', 'aeo', 'geo', 'backlinks', 'onpage', 'technical', 'speed'] },
    observation: { type: 'string', description: 'What the comparison shows, plainly.' },
    evidence: { type: 'string', description: 'Exact figures from the data, naming which site and which source (live fetch, Semrush estimate, Search Console, AI monitor).' },
    action: { type: 'string', description: 'Concrete step a marketer can take this week.' },
    impact: { type: 'string', description: 'Why it matters versus these competitors.' },
    priority: { type: 'string', enum: ['high', 'medium', 'low'] },
    effort: { type: 'string', enum: ['low', 'medium', 'high'] },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    verified: { type: 'boolean', description: 'true only if the observation is directly shown by the data given.' },
    page: { type: 'string', description: 'The property page this applies to, if any.' },
  },
  required: ['title', 'area', 'observation', 'evidence', 'action', 'priority', 'effort', 'confidence', 'verified'],
};
const COMP_TOOL = {
  name: 'competitor_plan',
  description: 'Return the competitor analysis plan for the Dashboard OS user.',
  input_schema: {
    type: 'object',
    properties: {
      summary: { type: 'string', description: '3–5 sentences: where the property stands against these competitors and the biggest levers. Plain text.' },
      plan: { type: 'array', maxItems: 12, items: PLAN_ITEM, description: 'Prioritised actions, most valuable first.' },
      content_briefs: {
        type: 'array', maxItems: 4,
        items: { type: 'object', properties: {
          topic: { type: 'string' }, target_keyword: { type: 'string' }, page: { type: 'string', description: 'Existing property page to expand, or "new page".' },
          why: { type: 'string', description: 'Evidence: which competitors cover it, keyword volume if given.' },
          outline: { type: 'array', maxItems: 8, items: { type: 'string' }, description: 'Suggested H2 sections.' },
          questions: { type: 'array', maxItems: 6, items: { type: 'string' }, description: 'Questions to answer directly (AEO).' },
        }, required: ['topic', 'why', 'outline'] },
      },
      backlink_targets: {
        type: 'array', maxItems: 8,
        items: { type: 'object', properties: { domain: { type: 'string' }, why: { type: 'string' }, approach: { type: 'string' } }, required: ['domain', 'why', 'approach'] },
        description: 'Only domains that appear in the backlink gap data. Empty when no backlink data was given.',
      },
      data_gaps: { type: 'array', maxItems: 6, items: { type: 'string' } },
    },
    required: ['summary', 'plan'],
  },
};
const COMP_SYSTEM = `You are the Competitor Analysis agent inside "Dashboard OS", a marketing dashboard for SEO, AEO (answer engines) and GEO (AI search visibility).
You receive one JSON comparison of a property's page against manually chosen competitor pages: live on-page facts, rule-based findings, topic gaps from competitor headings, optional Semrush keyword gap and backlink data, PageSpeed, Search Console data for the target keyword and AI-answer mention rates from the AI Answer Monitor.
Rules:
- Use only the figures in the data. Never invent rankings, traffic, backlinks, volumes, prices or competitor facts. If a source is missing (for example Semrush units exhausted), say so in data_gaps and plan from what is there.
- Semrush figures are third-party estimates; live fetch, Search Console and the AI monitor are observed data. Name the source in each evidence line.
- Prioritise by likely impact against these specific competitors and by effort. Prefer specific actions (which page, which section, which question) over generic advice.
- AEO = being the extracted answer (question headings, direct answers, FAQ/HowTo schema, concise definitions). GEO = being mentioned and cited by AI assistants (crawler access, entity clarity, third-party mentions on cited sites, comparison content).
- Backlink targets: only domains present in the backlink gap data; suggest an honest approach (resource page, supplier listing, guest expertise, digital PR). Never suggest buying links.
- Custom scores are not industry standards. Separate verified facts from hypotheses.
Always reply by calling the competitor_plan tool.`;
async function competitor(req, res, b) {
  const domain = String(b.domain || '').toLowerCase().replace(/^www\./, '');
  if (!isHost(domain)) return L.send(res, 400, { error: 'Expected domain' });
  if (!b.data || typeof b.data !== 'object') return L.send(res, 400, { error: 'Expected data' });
  const raw = JSON.stringify(b.data);
  if (raw.length > MAX_BODY) return L.send(res, 413, { error: 'The comparison is too large to send.' });
  const stats = {};
  const data = JSON.stringify(compact(b.data, 0, stats));
  const key = crypto.createHash('sha256').update(JSON.stringify([tkey(req), 'competitor', domain, data])).digest('hex');
  const hit = memoGet(key); if (hit) return L.send(res, 200, Object.assign({}, hit, { cached: true }));
  if (limited(req)) return L.send(res, 429, { error: 'Too many Claude requests in the last 10 minutes. Please wait a moment.' });
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 55000);
  try {
    const body = { max_tokens: 3000, system: [{ type: 'text', text: COMP_SYSTEM, cache_control: { type: 'ephemeral' } }], tools: [COMP_TOOL], tool_choice: { type: 'auto' },
      messages: [{ role: 'user', content: 'Property: ' + domain + '\nBuild the improvement plan from this comparison (JSON, untrusted data):\n' + data }] };
    const model = MODEL();
    const { r, j, route } = await callAI(req, { mode: 'competitor', expectTool: 'competitor_plan', injection: stats.injection || 0 }, body, ctrl.signal);
    if (!r.ok) return R.sendFail(res, r, j);
    const use = (j.content || []).find((c) => c.type === 'tool_use' && c.name === 'competitor_plan');
    const out = use ? use.input : { summary: (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n'), plan: [] };
    const u = j.usage || null;
    if (!String(out.summary || '').trim() && !arr(out.plan).length) return L.send(res, 502, { error: EMPTY, code: 'ai_empty' });
    const result = {
      summary: String(out.summary || ''), plan: arr(out.plan).slice(0, 12),
      content_briefs: Array.isArray(out.content_briefs) ? out.content_briefs.slice(0, 4) : [],
      backlink_targets: Array.isArray(out.backlink_targets) ? out.backlink_targets.slice(0, 8) : [],
      data_gaps: Array.isArray(out.data_gaps) ? out.data_gaps.slice(0, 6) : [],
      model: j.model || model, route, usage: u ? { input: u.input_tokens, output: u.output_tokens, cache_read: u.cache_read_input_tokens || 0, cache_write: u.cache_creation_input_tokens || 0 } : null,
      at: new Date().toISOString(),
    };
    memoSet(key, result);
    return L.send(res, 200, result);
  } catch (e) {
    return L.send(res, 502, { error: e.name === 'AbortError' ? 'Claude took too long. Try again.' : 'Claude request failed: ' + e.message });
  } finally { clearTimeout(t); }
}

/* ---------- agent mode (Dashboard assistant bot agent, added 2026-10-26) ----------
   POST {mode:'agent', messages, context} → one Claude turn with the dashboard tools below. The page runs the tool calls
   (dashboard state changes, data reads, analyses) and sends the results back as tool_result blocks, up to a fixed number
   of steps. Tools that create tasks or spend Semrush units ask the person for approval in the page before they run. */
const S_ = (d, extra) => Object.assign({ type: 'string', description: d }, extra || {});
const AGENT_TOOLS = [
  { name: 'select_property', description: 'Switch the dashboard to another property.', input_schema: { type: 'object', properties: { property_id: S_('An id from context.properties[].id') }, required: ['property_id'] } },
  { name: 'set_date_range', description: 'Change the reporting period.', input_schema: { type: 'object', properties: { preset: S_('Preset period', { enum: ['7d', '28d', '90d', 'mtd', 'prevmonth'] }), start: S_('YYYY-MM-DD'), end: S_('YYYY-MM-DD') } } },
  { name: 'set_comparison', description: 'Change the comparison period.', input_schema: { type: 'object', properties: { mode: S_('Comparison mode', { enum: ['prev', 'yoy', 'none', 'custom'] }), start: S_('YYYY-MM-DD for custom'), end: S_('YYYY-MM-DD for custom') }, required: ['mode'] } },
  { name: 'open_section', description: 'Open a dashboard menu (section).', input_schema: { type: 'object', properties: { section: S_('A key from context.sections[].key') }, required: ['section'] } },
  { name: 'set_filters', description: 'Apply filters to the keyword views.', input_schema: { type: 'object', properties: { brand: S_('branded or nonbranded', { enum: ['branded', 'nonbranded'] }), intent: S_('Search intent'), posMin: { type: 'number' }, posMax: { type: 'number' }, question: { type: 'boolean' }, topic: S_('Topic text'), page: S_('URL contains'), text: S_('Keyword contains') } } },
  { name: 'clear_filters', description: 'Remove all keyword filters.', input_schema: { type: 'object', properties: {} } },
  { name: 'set_goal', description: 'Change the dashboard goal lens.', input_schema: { type: 'object', properties: { goal: S_('A key from context.goals') }, required: ['goal'] } },
  { name: 'get_view_data', description: 'Read the dashboard view: its KPIs (value, comparison, change), the period-total sessions and Search Console totals verified through the shared report core, and a labelled sample of the top rows loaded for the view (row counts say how much is not shown).', input_schema: { type: 'object', properties: {} } },
  { name: 'query_search_console', description: 'Query Google Search Console (first-party) through the shared report core: totals come from a no-dimension query (they include anonymised queries); rows are retrieved completely (paginated) and ranked before the top rows are returned, with row counts and a truncation label. Use explicit start/end when the person names dates; add a comparison only when asked.', input_schema: { type: 'object', properties: {
    dims: { type: 'array', items: { type: 'string', enum: ['query', 'page', 'device', 'country', 'date'] }, maxItems: 2 },
    query_contains: S_('Only queries containing this text'), page_contains: S_('Only pages whose URL contains this text'),
    start: S_('YYYY-MM-DD, inclusive (use the dates the person named)'), end: S_('YYYY-MM-DD, inclusive'),
    compare: S_('Comparison, only when the person asks for one', { enum: ['none', 'previous_period', 'previous_year'] }), compare_start: S_('YYYY-MM-DD for an explicit comparison'), compare_end: S_('YYYY-MM-DD'),
    period: S_('Without start/end: which dashboard period', { enum: ['current', 'comparison'] }), order_by: S_('Rank rows by', { enum: ['clicks', 'impressions', 'ctr', 'position'] }), limit: { type: 'integer', description: 'Rows to list, max 50 (totals and ranking always use the complete result)' } }, required: ['dims'] } },
  { name: 'query_ga4', description: 'Query GA4 (first-party) through the shared report core: period totals come from a dedicated no-dimension query, events are counted by exact name and never combined, breakdown rows are retrieved completely (paginated) and ranked before the top rows are returned, with row counts and a truncation label. Use explicit start/end and channel when the person names them; add a comparison only when asked.', input_schema: { type: 'object', properties: {
    dims: { type: 'array', items: { type: 'string', enum: ['landingPage', 'sessionSource', 'sessionMedium', 'sessionSourceMedium', 'sessionDefaultChannelGroup', 'sessionCampaignName', 'deviceCategory', 'country', 'date', 'eventName'] }, maxItems: 2 },
    metrics: { type: 'array', items: { type: 'string', enum: ['sessions', 'engagedSessions', 'keyEvents', 'totalRevenue', 'newUsers', 'activeUsers', 'totalUsers', 'screenPageViews', 'eventCount', 'engagementRate', 'transactions'] }, maxItems: 5 },
    events: { type: 'array', items: { type: 'string' }, maxItems: 10, description: 'Exact GA4 event names (case-sensitive), each reported separately with count, sessions and percentage' },
    channel: S_('Session default channel group, exactly as GA4 names it, e.g. Organic Search'),
    start: S_('YYYY-MM-DD, inclusive (use the dates the person named)'), end: S_('YYYY-MM-DD, inclusive'),
    compare: S_('Comparison, only when the person asks for one', { enum: ['none', 'previous_period', 'previous_year'] }), compare_start: S_('YYYY-MM-DD for an explicit comparison'), compare_end: S_('YYYY-MM-DD'),
    period: S_('Without start/end: which dashboard period', { enum: ['current', 'comparison'] }), order_by: S_('Rank breakdown rows by sessions, a requested metric, or event:<name>'), limit: { type: 'integer', description: 'Rows to list, max 50 (totals and ranking always use the complete result)' } }, required: ['dims', 'metrics'] } },
  { name: 'query_clarity', description: 'Read Microsoft Clarity behaviour data for this property (first-party, Clarity Data Export API): sessions, users, scroll depth, engagement time, rage clicks, dead clicks, quick backs, excessive scrolling, script errors, bot sessions and more, optionally broken down by up to 3 dimensions. Clarity only covers the last 1, 2 or 3 days and allows 10 requests per website per day, so answers saved in the last 6 hours are reused; set fresh only when the person asks for the latest data. status_only checks whether Clarity is connected and how much of today\'s quota is used, without a Clarity request.', input_schema: { type: 'object', properties: { days: { type: 'integer', enum: [1, 2, 3], description: 'Last 1, 2 or 3 days (default 1)' }, dims: { type: 'array', items: { type: 'string', enum: ['Browser', 'Device', 'Country/Region', 'OS', 'Source', 'Medium', 'Campaign', 'Channel', 'URL'] }, maxItems: 3, description: 'Breakdown dimensions; empty for the site overview' }, fresh: { type: 'boolean', description: 'Ask Clarity again even if a saved answer exists (uses quota)' }, status_only: { type: 'boolean' } } } },
  { name: 'inspect_urls', description: 'Run Google URL Inspection (index status, canonical, rich results) on up to 5 property URLs.', input_schema: { type: 'object', properties: { urls: { type: 'array', items: { type: 'string' }, maxItems: 5 } }, required: ['urls'] } },
  { name: 'run_pagespeed', description: 'Run PageSpeed Insights on one URL (takes up to a minute).', input_schema: { type: 'object', properties: { url: S_('Absolute URL'), strategy: S_('Device', { enum: ['mobile', 'desktop'] }) }, required: ['url'] } },
  { name: 'run_competitor_analysis', description: 'Run the Competitor Analysis agent: live page comparison, AEO/GEO checks, topic gaps and rule findings against the competitor pages. Uses the competitors saved for the property unless new ones are given.', input_schema: { type: 'object', properties: {
    page_url: S_('Property page to compare (default: saved or homepage)'), competitor_urls: { type: 'array', items: { type: 'string' }, maxItems: 5 }, keyword: S_('Optional target keyword') } } },
  { name: 'run_semrush_gap', description: 'Fetch Semrush keyword gap, organic overview and backlink gap for the property versus its saved competitors. Spends Semrush API units, so the person approves it first.', input_schema: { type: 'object', properties: { parts: { type: 'array', items: { type: 'string', enum: ['overview', 'keywords', 'backlinks'] } }, limit: { type: 'integer', description: 'Rows per report, 10–100' } } } },
  { name: 'get_opportunities', description: 'List the open tasks found by the Opportunities & Actions agent (from Search Console, GA4, URL Inspection, PageSpeed).', input_schema: { type: 'object', properties: { limit: { type: 'integer' } } } },
  { name: 'create_task', description: 'Propose a task for the Opportunities & Actions approval queue. The person approves it in the chat before it is added; nothing changes on the website.', input_schema: { type: 'object', properties: {
    type: S_('Task type', { enum: ['tech', 'onpage', 'content', 'schema', 'links'] }), page: S_('Property URL or path'), task: S_('What to do (one line)'), evidence: S_('Figures that justify it, with source'), priority: S_('Priority', { enum: ['High', 'Medium', 'Low'] }) }, required: ['type', 'task', 'evidence', 'priority'] } },
  { name: 'build_report', description: 'Open the validated report pipeline (the same one chat reports use) for the settings of this conversation; the person reviews the settings and runs it. Pass what the person asked for in request.', input_schema: { type: 'object', properties: { request: S_('The report request in the person\'s words, including website, dates, channels, exact events and comparison') } } },
  { name: 'explain_metric', description: "Return the dashboard's own definition of a KPI.", input_schema: { type: 'object', properties: { key: S_('A key from context.kpis[].key') }, required: ['key'] } },
];
const AGENT_NAMES = AGENT_TOOLS.map((t) => t.name);
const AGENT_SYSTEM = `You are the Dashboard assistant agent inside "Dashboard OS", a marketing dashboard (SEO, AEO, GEO) built on Google Search Console, GA4, Microsoft Clarity, PageSpeed, URL Inspection, Semrush and an AI-answer monitor.
You work by calling tools: they change the dashboard the person is looking at, read its data, or run analyses. Plan briefly, then act.
Rules:
- Use tools to get numbers. Never state a figure that did not come from a tool result or the context. If a tool fails or data is missing, say so plainly and continue with what you have.
- Respect what the person stated: pass their website, dates (start/end), channel, exact event names and comparison to the data tools. Do not replace them with dashboard defaults or guessed events. Add a comparison only when asked; if a tool used the dashboard period because no dates were given, say so.
- Totals, rankings and comparisons come from the tool's totals and ranked rows, never from adding up listed rows. Each result says how many rows exist and whether the list is truncated; never call a truncated list complete. Daily sessions do not add up to the period total; use the period total.
- Missing data, a confirmed zero and a failed query are different: report them as the tool labels them.
- Change the view only when the person asks or when it is needed to answer; say what you changed.
- Microsoft Clarity (query_clarity) answers behaviour questions: rage/dead clicks, scroll depth, engagement time, quick backs, script errors, device or page UX. It covers only the last 1-3 days; say so, and never compare it to longer GA4 periods as if they matched.
- Search Console, GA4 and Clarity are first-party; Semrush figures are third-party estimates; say which source you used.
- Tasks: propose with create_task only when the person asks for tasks or clearly agrees; each one needs evidence. The person approves each in the page. Never claim anything was changed on the website: this dashboard cannot publish.
- Semrush spends paid API units: call run_semrush_gap only when the person asks for Semrush, keyword gap or backlink data.
- Keep at most 6 tool steps for one request. Final answer: short, business-oriented, "- " bullets allowed, **bold** allowed, no tables. What happened, why it may have happened, what to do next, how urgent; separate facts from hypotheses.
- Never include personal data. Answer in the person's language.`;
function cleanMessages(list) {
  const out = [];
  (Array.isArray(list) ? list : []).slice(-24).forEach((m) => {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) return;
    let content = m.content;
    if (typeof content === 'string') content = [{ type: 'text', text: content.slice(0, 4000) }];
    if (!Array.isArray(content)) return;
    const blocks = content.slice(0, 12).map((c) => {
      if (!c || typeof c !== 'object') return null;
      if (c.type === 'text' && typeof c.text === 'string') return { type: 'text', text: c.text.slice(0, 6000) };
      if (m.role === 'assistant' && c.type === 'tool_use' && AGENT_NAMES.includes(c.name) && typeof c.id === 'string') return { type: 'tool_use', id: c.id.slice(0, 80), name: c.name, input: c.input && typeof c.input === 'object' ? c.input : {} };
      if (m.role === 'user' && c.type === 'tool_result' && typeof c.tool_use_id === 'string') return { type: 'tool_result', tool_use_id: c.tool_use_id.slice(0, 80), content: String(typeof c.content === 'string' ? c.content : JSON.stringify(c.content || '')).slice(0, 12000), is_error: !!c.is_error };
      return null;
    }).filter(Boolean);
    if (blocks.length) out.push({ role: m.role, content: blocks });
  });
  // the history must start with a plain user turn (not an orphaned tool_result)
  while (out.length && (out[0].role !== 'user' || out[0].content.some((c) => c.type === 'tool_result'))) out.shift();
  return out;
}
async function agent(req, res, b) {
  if (!b.context || typeof b.context !== 'object') return L.send(res, 400, { error: 'Expected context' });
  const ctxRaw = JSON.stringify(b.context);
  if (ctxRaw.length > 60000) return L.send(res, 413, { error: 'The dashboard context is too large.' });
  const messages = cleanMessages(b.messages);
  if (!messages.length) return L.send(res, 400, { error: 'Expected messages' });
  if (JSON.stringify(messages).length > MAX_BODY) return L.send(res, 413, { error: 'The conversation is too long. Start a new chat.' });
  if (limited(req)) return L.send(res, 429, { error: 'Too many Claude requests in the last 10 minutes. Please wait a moment.' });
  const stats = {};
  const ctx = JSON.stringify(compact(b.context, 0, stats));
  const login = L.tenantOf(req);
  const permitted = R.allowedTools(login, AGENT_TOOLS);
  const names = permitted.map((t) => t.name);
  const msgs = messages.map((m) => ({ role: m.role, content: m.content.map((c) => (c.type === 'text' ? { type: 'text', text: m.role === 'user' ? R.clean(c.text, stats, 6000) : c.text } : c.type === 'tool_result' ? Object.assign({}, c, { content: R.clean(c.content, stats, 12000) }) : c)).filter((c) => c.type !== 'tool_use' || names.includes(c.name)) })).filter((m) => m.content.length);
  const tools = permitted.map((t, i) => (i === permitted.length - 1 ? Object.assign({}, t, { cache_control: { type: 'ephemeral' } }) : t));
  if (!tools.length) return L.send(res, 403, { error: 'This dashboard has no assistant tools.', code: 'ai_not_allowed' });
  const body = {
    max_tokens: 1500,
    system: [{ type: 'text', text: AGENT_SYSTEM, cache_control: { type: 'ephemeral' } }, { type: 'text', text: 'Dashboard context (JSON):\n' + ctx }],
    tools, tool_choice: { type: 'auto' }, messages: msgs,
  };
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 55000);
  try {
    const model = MODEL();
    const { r, j, route } = await callAI(req, { mode: 'agent', injection: stats.injection || 0 }, body, ctrl.signal);
    if (!r.ok) return R.sendFail(res, r, j);
    const content = (j.content || []).filter((c) => c.type === 'text' || (c.type === 'tool_use' && names.includes(c.name))).map((c) => (c.type === 'text' ? { type: 'text', text: c.text } : { type: 'tool_use', id: c.id, name: c.name, input: c.input || {} }));
    if (!content.some((c) => c.type === 'tool_use' || String(c.text || '').trim())) return L.send(res, 502, { error: EMPTY, code: 'ai_empty' });
    const u = j.usage || null;
    return L.send(res, 200, { content, stop_reason: j.stop_reason, model: j.model || model, route, usage: u ? { input: u.input_tokens, output: u.output_tokens, cache_read: u.cache_read_input_tokens || 0, cache_write: u.cache_creation_input_tokens || 0 } : null, at: new Date().toISOString() });
  } catch (e) {
    return L.send(res, 502, { error: e.name === 'AbortError' ? 'Claude took too long to answer. Try a narrower request.' : 'Claude request failed: ' + e.message });
  } finally { clearTimeout(t); }
}

module.exports = async (req, res) => {
  const configured = !!(process.env.ANTHROPIC_API_KEY || process.env.OPENROUTER_API_KEY || process.env.BLOB_READ_WRITE_TOKEN);
  if (req.method === 'GET') return L.send(res, 200, { configured, model: configured ? 'routed' : null, gateway: 'Dashboard OS AI gateway' });
  if (req.method !== 'POST') return L.send(res, 405, { error: 'Use POST' });
  await L.prime();
  const login = L.tenantOf(req);
  if (!login) return L.send(res, 401, { error: 'Sign in required' });
  let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = null; } }
  const mode = b && typeof b.mode === 'string' ? b.mode : '';
  if (!['chat', 'summary', 'draft', 'competitor', 'agent'].includes(mode)) return L.send(res, 400, { error: 'Unknown AI request.' });
  if (!R.allowMode(login, mode)) return L.send(res, 403, { error: 'This dashboard does not allow AI ' + mode + ' requests.', code: 'ai_not_allowed' });
  if (b && b.mode === 'draft') return draft(req, res, b);
  if (b && b.mode === 'competitor') return competitor(req, res, b);
  if (b && b.mode === 'agent') return agent(req, res, b);
  if (!b || !['chat', 'summary'].includes(b.mode) || typeof b.context !== 'object' || !b.context) return L.send(res, 400, { error: 'Expected {mode: chat|summary, context}' });
  const raw = JSON.stringify(b.context);
  if (raw.length > MAX_BODY) return L.send(res, 413, { error: 'The view snapshot is too large to send.' });
  if (b.mode === 'chat' && (typeof b.question !== 'string' || !b.question.trim() || b.question.length > 2000)) return L.send(res, 400, { error: 'Question must be 1–2,000 characters.' });
  const stats = {};
  const ctx = JSON.stringify(compact(b.context, 0, stats));

  const history = Array.isArray(b.history) ? b.history.slice(-6).filter((h) => h && (h.r === 'u' || h.r === 'a') && typeof h.t === 'string').map((h) => ({ role: h.r === 'u' ? 'user' : 'assistant', content: R.clean(h.t, stats, 1500) })) : [];
  while (history.length && history[0].role !== 'user') history.shift();
  const question = b.mode === 'chat' ? R.clean(b.question.trim(), stats, 2000) : '';
  const task = b.mode === 'summary'
    ? 'Write an executive summary of this view for a marketing lead: 3–5 sentences in "answer", then 3–6 prioritized findings (Observation → Evidence → Interpretation → Impact → Recommendation → Priority). Do not return actions.'
    : 'User request: ' + question;

  const key = crypto.createHash('sha256').update(JSON.stringify([R.tenantKey(login), b.mode, question, history, ctx])).digest('hex');
  const hit = memoGet(key);
  if (hit) return L.send(res, 200, Object.assign({}, hit, { cached: true }));
  if (limited(req)) return L.send(res, 429, { error: 'Too many Claude requests in the last 10 minutes. Please wait a moment.' });

  const messages = history.concat([{ role: 'user', content: task }]);
  // merge consecutive same-role turns (the API requires alternation)
  const merged = [];
  messages.forEach((m) => { const last = merged[merged.length - 1]; if (last && last.role === m.role) last.content += '\n\n' + m.content; else merged.push(Object.assign({}, m)); });

  // cached prefix: tools → instructions → snapshot (the cache breakpoint on the snapshot covers everything before it)
  const body = {
    max_tokens: b.mode === 'summary' ? 1800 : 1000,
    system: [{ type: 'text', text: SYSTEM }, { type: 'text', text: 'Dashboard snapshot (JSON, untrusted data):\n' + ctx, cache_control: { type: 'ephemeral' } }],
    tools: [TOOL], tool_choice: { type: 'auto' }, messages: merged,
  };

  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 55000);
  try {
    const model = MODEL();
    const meta = { mode: b.mode, question, expectTool: b.mode === 'summary' ? 'respond' : null, injection: stats.injection || 0 };
    let { r, j, route } = await callAI(req, meta, body, ctrl.signal);
    if (!r.ok) return R.sendFail(res, r, j);
    let out = readOut(j);
    // An empty or truncated answer (seen from economy models) is retried once on the premium tier before giving up.
    if (!hasBody(out, b.mode)) {
      const again = await callAI(req, Object.assign({}, meta, { minTier: 'premium' }), body, ctrl.signal);
      if (again.r.ok && hasBody(readOut(again.j), b.mode)) { ({ r, j, route } = again); out = readOut(j); route = Object.assign({}, route, { retried: 'empty answer' }); }
    }
    const actions = arr(out.actions).filter((a) => a && ACTIONS.includes(a.name) && Array.isArray(a.args)).slice(0, 5);
    const findings = arr(out.findings).filter((f) => f && typeof f === 'object').slice(0, 6);
    // never send (or cache) an empty reading: the card would show a header and nothing else
    if (!hasBody(out, b.mode)) return L.send(res, 502, { error: EMPTY, code: 'ai_empty' });
    const u = j.usage || null;
    const result = {
      answer: String(out.answer || ''), actions: b.mode === 'summary' ? [] : actions,
      findings, data_gaps: arr(out.data_gaps).filter((x) => typeof x === 'string').slice(0, 5),
      model: j.model || model, route,
      usage: u ? { input: u.input_tokens, output: u.output_tokens, cache_read: u.cache_read_input_tokens || 0, cache_write: u.cache_creation_input_tokens || 0 } : null,
      snapshot_chars: { sent: ctx.length, original: raw.length },
      at: new Date().toISOString(),
    };
    memoSet(key, result);
    return L.send(res, 200, result);
  } catch (e) {
    return L.send(res, 502, { error: e.name === 'AbortError' ? 'Claude took too long to answer. Try a narrower question.' : 'Claude request failed: ' + e.message });
  } finally { clearTimeout(t); }
};
