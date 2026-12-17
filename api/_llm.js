// Claude readings that replace the former rule-based logic (added 2026-10-26).
//   tasks: the Opportunities & Actions agent sends the loaded Search Console / GA4 / URL Inspection / PageSpeed data;
//          Claude decides which SEO tasks exist, why, and how urgent they are (no thresholds or rules in code).
// Served through POST /api/settings?llm=tasks (keeps the Hobby plan's function count). The API key stays on the server.
// Since 2026-10-27 the call goes through the AI gateway (_router.js): routing, OpenRouter, fallback, budgets, approvals,
// injection / PII cleaning of the data and usage tracking.
const crypto = require('crypto');
const L = require('./_lib');

const R = require('./_router');
const MAX_BODY = 140 * 1024;
const memo = new Map();
const hits = [];
const limited = () => { const now = Date.now(); while (hits.length && now - hits[0] > 600000) hits.shift(); if (hits.length >= 40) return true; hits.push(now); return false; };

const TASKS_TOOL = {
  name: 'tasks',
  description: 'Return the SEO tasks you found in the data, most valuable first.',
  input_schema: {
    type: 'object',
    properties: {
      summary: { type: 'string', description: '2–4 sentences: what the data says about this site right now and where the biggest opportunity is.' },
      tasks: {
        type: 'array', maxItems: 40,
        items: {
          type: 'object',
          properties: {
            agent: { type: 'string', enum: ['tech', 'onpage', 'content', 'schema', 'links'], description: 'tech = indexing, canonicals, lost pages, speed; onpage = titles/meta/CTR/striking distance; content = FAQ and question searches, content gaps; schema = structured data; links = redirects, internal links, calls to action' },
            type: { type: 'string', description: 'Short machine label, e.g. lowctr, striking, lost, redirect, index, canonical, speed, schema, faq, cta, content.' },
            page: { type: 'string', description: 'The affected URL or path exactly as it appears in the data.' },
            task: { type: 'string', description: 'The action to take, one sentence, imperative.' },
            evidence: { type: 'string', description: 'The exact figures from the data that justify it (period, clicks, impressions, CTR, position, sessions, inspection verdict…).' },
            why: { type: 'string', description: 'Why this matters / likely cause. Say "hypothesis" when the data does not prove it.' },
            priority: { type: 'string', enum: ['High', 'Medium', 'Low'] },
            est: { type: 'number', description: 'Estimated extra monthly clicks if fixed, only when the data supports an estimate; omit otherwise.' },
            draft: { type: 'string', enum: ['meta', 'faq', 'none'], description: 'meta = Claude can draft a new title + meta description; faq = Claude can draft FAQ entries; none = no copy draft.' },
            target: { type: 'string', description: 'For redirects: the suggested live target URL from the data, if any.' },
          },
          required: ['agent', 'type', 'page', 'task', 'evidence', 'priority', 'draft'],
        },
      },
      data_gaps: { type: 'array', maxItems: 6, items: { type: 'string' } },
    },
    required: ['summary', 'tasks'],
  },
};
const TASKS_SYSTEM = `You are the Opportunities & Actions agent inside "Dashboard OS", an SEO / AEO / GEO dashboard.
You receive one property's first-party data as JSON: Search Console pages for the period and the comparison period, top query × page rows, GA4 organic landing pages, URL Inspection results and PageSpeed results (each may be missing).
Read the data like a senior SEO and decide which tasks are worth doing. There are no fixed rules or thresholds — use judgement, compare against this site's own figures, and skip anything trivial.
- Use only figures that are in the data; quote them in "evidence". Never invent pages, numbers or causes.
- Lower position is better. CTR is a fraction (0.05 = 5%). Respect the period and comparison given.
- Typical findings: pages with a low CTR for their position, pages ranking just off page one, pages that lost impressions versus the comparison period (and a likely redirect target from the live pages), question searches the page does not answer, indexing / canonical problems, missing or broken structured data, slow pages, landing pages with traffic but no key events.
- One task per page and problem. Prefer fewer, higher-value tasks. Mark hypotheses as such in "why".
- Use draft = "meta" for title / meta description work and "faq" for FAQ answers; otherwise "none".`;

async function handle(req, res, mode, b) {
  if (mode !== 'tasks') return L.send(res, 400, { error: 'Unknown reading' });
  if (!b || typeof b.data !== 'object' || !b.data) return L.send(res, 400, { error: 'Expected {data}' });
  if (JSON.stringify(b.data).length > MAX_BODY) return L.send(res, 413, { error: 'The data snapshot is too large.' });
  const stats = {};
  const data = JSON.stringify(R.cleanDeep(b.data, stats));
  const key = crypto.createHash('sha256').update(R.tenantKey(L.tenantOf(req)) + mode + data).digest('hex');
  const hit = memo.get(key); if (hit && hit.exp > Date.now()) return L.send(res, 200, Object.assign({}, hit.val, { cached: true }));
  if (limited()) return L.send(res, 429, { error: 'Too many Claude requests in the last 10 minutes. Please wait a moment.' });
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 55000);
  try {
    const { r, j } = await R.call(req, { mode: 'tasks', expectTool: 'tasks', injection: stats.injection || 0 }, {
      max_tokens: 4000,
      system: [{ type: 'text', text: TASKS_SYSTEM, cache_control: { type: 'ephemeral' } }],
      tools: [TASKS_TOOL], tool_choice: { type: 'auto' }, // some models refuse a forced tool call
      messages: [{ role: 'user', content: 'Property data (JSON):\n' + data + '\n\nCall the tasks tool with your result.' }],
    }, ctrl.signal);
    if (!r.ok) return R.sendFail(res, r, j);
    const use = (j.content || []).find((c) => c.type === 'tool_use');
    let out = use ? use.input : null;
    if (!out) { const text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n'); const m = text.match(/```(?:json)?\s*([\s\S]*?)```/) || text.match(/(\{[\s\S]*\})/); try { out = m ? JSON.parse(m[1]) : null; } catch (e) { out = null; } }
    if (!out) out = { summary: '', tasks: [] };
    const val = { summary: String(out.summary || ''), tasks: Array.isArray(out.tasks) ? out.tasks.slice(0, 40) : [], data_gaps: Array.isArray(out.data_gaps) ? out.data_gaps : [], model: j.model, at: new Date().toISOString() };
    if (memo.size > 100) memo.delete(memo.keys().next().value);
    memo.set(key, { val, exp: Date.now() + 6 * 3600 * 1000 });
    return L.send(res, 200, val);
  } catch (e) {
    return L.send(res, 502, { error: e.name === 'AbortError' ? 'Claude took too long. Try again.' : 'Claude request failed: ' + e.message });
  } finally { clearTimeout(t); }
}
module.exports = { handle };
