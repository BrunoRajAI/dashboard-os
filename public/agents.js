/* SEO OS — Opportunities & Actions Agent (added 2026-10-22; one agent since 2026-10-22, the multi-agent version is
   planned for the future master dashboard). Needs gfirst.js (window.SEOGF).
   One agent finds work in Search Console, GA4, URL Inspection and PageSpeed data, Claude drafts the copy, and a person
   approves every change before anything is applied (human in the loop). Task types it covers:
     Technical      not-indexed pages, canonical mismatches, pages that lost all impressions, slow pages
     On-page        low CTR for the position (vs this site's own CTR curve) and striking-distance pages; drafts titles/meta
     Content & FAQ  question searches ranking 4–20; drafts FAQ entries
     Schema         inspected product/blog pages without detected rich results
     Redirects & links  301 targets for lost pages; blog posts with traffic but no key events
   Plus: approval queue (edit, approve / reject, mark applied, log, CSV export) and before/after check of applied changes.
   Since 2026-10-26 there are no rules or thresholds: Claude reads the loaded data and decides the tasks, evidence and
   priority (POST /api/settings?llm=tasks, api/_llm.js), and writes the drafts (api/ai.js mode "draft"). The queue is
   kept in this browser (localStorage) and can be exported / imported as JSON. */
(function () {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ls = { get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } } };
  const nf = (d) => new Intl.NumberFormat('en-US', { maximumFractionDigits: d });
  const fN = (v) => (v == null || isNaN(v) ? '—' : nf(0).format(v));
  const fP = (v) => (v == null || isNaN(v) ? '—' : (v * 100).toFixed(1) + '%');
  const fPos = (v) => (v == null || isNaN(v) ? '—' : v.toFixed(1));
  const div = (a, b) => (b ? a / b : null);
  const okd = (x) => x && x.ok;
  const path = (u) => { let s = String(u || ''); try { if (/^https?:/i.test(s)) s = new URL(s).pathname; } catch (e) { /* keep */ } s = s.split('?')[0].split('#')[0] || '/'; return s.length > 1 ? s.replace(/\/+$/, '') : '/'; };
  const iso = (d) => d.toISOString().slice(0, 10);
  const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  const Q_RE = /^(who|what|when|where|why|how|which|can|could|does|do|is|are|should|will|would|did)\b/i;
  const PRODUCT_RE = /\/(products?|shop|store|collections?|item|p)\//i;
  const BLOG_RE = /\/(blog|blogs|news|articles?|resources)\//i;
  const SECTION = 'actions';

  const AGENTS = [
    { id: 'tech', name: 'Technical Audit Agent', role: 'Not-indexed pages, canonical mismatches, lost pages, slow pages', mode: 'Finds issues', src: 'Search Console · URL Inspection · PageSpeed' },
    { id: 'onpage', name: 'On-Page Optimizer Agent', role: 'Low CTR for the position and striking-distance pages; drafts titles and meta descriptions', mode: 'Drafts with Claude', src: 'Search Console' },
    { id: 'content', name: 'Content & FAQ Agent', role: 'Question searches ranking 4–20; drafts FAQ entries', mode: 'Drafts with Claude', src: 'Search Console' },
    { id: 'schema', name: 'Schema Agent', role: 'Product and blog pages with no detected rich results', mode: 'Finds issues', src: 'URL Inspection' },
    { id: 'links', name: 'Redirect & Link Agent', role: '301 targets for lost pages; blog posts with traffic but no key events', mode: 'Finds issues', src: 'Search Console · GA4' },
    { id: 'approve', name: 'Approval & Execution Agent', role: 'Queue, edit, approve or reject, apply, log and export', mode: 'Human approval', src: 'You' },
    { id: 'verify', name: 'Verification Agent', role: 'Clicks and CTR 28 days before vs after each applied change', mode: 'Checks results', src: 'Search Console' },
  ];
  const AG = Object.fromEntries(AGENTS.map((a) => [a.id, a]));
  const TYPE = { tech: 'Technical', onpage: 'On-page', content: 'Content & FAQ', schema: 'Schema', links: 'Redirects & links' };
  const STATUSES = ['Proposed', 'Drafted', 'Approved', 'Applied', 'Rejected'];

  const css = `.ag-roster{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px}
.ag-a{border:1px solid var(--so-line);border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:4px;background:var(--so-panel)}
.ag-a b{font-size:13px}.ag-a .r{font-size:11.5px;color:var(--so-muted);line-height:1.4}.ag-a .n{font:400 22px var(--font-anthropic-serif)}
.ag-a .m{font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;font-weight:600;color:var(--so-s1,#2482AB)}
.ag-a.off{opacity:.65}.ag-tools{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:0 0 10px}
.ag-tools select,.ag-tools input{border:1px solid var(--so-line);border-radius:8px;padding:4px 8px;font:12px var(--font-anthropic-sans);background:var(--so-bg);color:inherit}
.ag-row td{vertical-align:top}.ag-row .t{white-space:normal;min-width:220px;max-width:340px}.ag-row .ev{white-space:normal;max-width:300px;color:var(--so-muted);font-size:12px}
.ag-btns{display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end}.ag-draft{background:var(--so-bg);border:1px solid var(--so-line);border-radius:10px;padding:10px 12px;margin:6px 0;text-align:left;white-space:normal}
.ag-draft label{display:block;font-size:11px;font-weight:600;color:var(--so-muted);margin:6px 0 2px}.ag-draft textarea{width:100%;box-sizing:border-box;border:1px solid var(--so-line);border-radius:8px;padding:6px 8px;font:12.5px var(--font-anthropic-sans);background:var(--so-panel);color:inherit;resize:vertical}
.ag-draft .cur{font-size:12px;color:var(--so-muted)}.ag-draft .cc{font-size:11px;color:var(--so-muted)}.ag-draft .cc.bad{color:var(--so-bad,#b3261e)}
.ag-log{font-size:12px;color:var(--so-muted);margin:0;padding-left:18px;max-height:180px;overflow:auto}
#sec-actions #act-goal,#sec-actions #act-table{display:none}
#ag-queue .gf-tbl th,#ag-queue .gf-tbl td{text-align:left}#ag-queue .gf-tbl th:last-child,#ag-queue .gf-tbl td:last-child{text-align:right}
.gf-pill.info{background:color-mix(in srgb,var(--so-s1,#2482AB) 14%,transparent);color:var(--so-s1,#2482AB)}`;
  const st = document.createElement('style'); st.id = 'ag-css'; st.textContent = css; document.head.appendChild(st);

  /* ---------- state (per property, this browser) ---------- */
  const key = (pid) => 'seoos_agents:' + pid;
  const load = (pid) => Object.assign({ tasks: {}, log: [] }, ls.get(key(pid), {}));
  const save = (pid, s) => { s.log = s.log.slice(-200); return ls.set(key(pid), s); };
  const UI = Object.assign({ agent: 'all', status: 'open', pri: 'all', q: '', open: '' }, ls.get('ag_ui', {}));
  if (UI.agent !== 'all' && !['tech', 'onpage', 'content', 'schema', 'links'].includes(UI.agent)) UI.agent = 'all';
  let who = 'you';
  fetch('/api/google/status', { credentials: 'same-origin' }).then((r) => r.json()).then((j) => { if (j && j.email) who = j.email; }).catch(() => {});

  /* ---------- data ---------- */
  const G = () => window.SEOGF;
  const gq = (c, r, dims, extra) => (c.gsc && r ? G().load(Object.assign({ kind: 'gscr', id: c.gsc, start: r.start, end: r.end, dims, rowLimit: 5000 }, extra || {})) : null);
  const ga = (c, r, dims, metrics, extra) => (c.ga4 && r ? G().load(Object.assign({ kind: 'ga4r', id: c.ga4, start: r.start, end: r.end, dims, metrics, limit: 1000 }, extra || {})) : null);
  const bucket = (p) => (p <= 1.5 ? 1 : p <= 2.5 ? 2 : p <= 3.5 ? 3 : p <= 5.5 ? 5 : p <= 7.5 ? 7 : p <= 10.5 ? 10 : 20);
  const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const words = (p) => path(p).toLowerCase().split(/[\/\-_.]+/).filter((w) => w.length > 2);
  const sim = (a, b) => { const A = new Set(words(a)), B = new Set(words(b)); if (!A.size || !B.size) return 0; let n = 0; A.forEach((w) => { if (B.has(w)) n++; }); return n / (A.size + B.size - n); };

  // Claude reads the loaded data and decides the tasks — no rules or thresholds in this file
  const LLM = {}; // pid|data signature → { status, tasks, summary, error, model, at }
  const hashStr = (t) => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
  const pick = (rows, keys, n) => (rows || []).slice(0, n).map((r) => { const o = {}; keys.forEach((k) => { const v = r[k]; if (v == null || v === '') return; o[k] = typeof v === 'number' ? Math.round(v * 10000) / 10000 : String(v).slice(0, 200); }); return o; });
  function gather(c) {
    const pg = gq(c, c.cur, ['page']), pgB = gq(c, c.cmp, ['page']);
    const pq = gq(c, c.cur, ['query', 'page'], { rowLimit: 5000 });
    const lp = ga(c, c.cur, ['landingPage'], ['sessions', 'engagedSessions', 'keyEvents'], { channel: 'Organic Search', limit: 5000 });
    const loading = [pg, pq, lp].some((x) => x && x.loading) || !!(c.cmp && pgB && pgB.loading);
    const need = [];
    if (!c.gsc) need.push('Link a Search Console property (Google button) so the agent can read search data.');
    if (!c.ga4) need.push('Link a GA4 property so the agent can see landing-page sessions and key events.');
    if (!c.cmp) need.push('Choose a comparison period so the agent can compare against the previous period.');
    const insp = ls.get('gf_insp:' + c.pid, null); if (!(insp && insp.rows)) need.push('Run "Inspect top pages" in Technical SEO so the agent can check indexing and rich results.');
    const psi = ls.get('gf_psi:' + c.pid, null); if (!(psi && psi.rows)) need.push('Run "Test page speed" in Technical SEO so the agent can see page speed.');
    const byImp = (a, b) => (b.impressions || 0) - (a.impressions || 0);
    const data = {
      domain: c.domain, period: c.cur, comparison: c.cmp || null,
      search_console_pages: okd(pg) ? pick(pg.rows.slice().sort(byImp), ['page', 'clicks', 'impressions', 'ctr', 'position'], 150) : null,
      search_console_pages_comparison: okd(pgB) ? pick(pgB.rows.slice().sort(byImp), ['page', 'clicks', 'impressions', 'ctr', 'position'], 150) : null,
      search_console_queries: okd(pq) ? pick(pq.rows.slice().sort(byImp), ['query', 'page', 'clicks', 'impressions', 'ctr', 'position'], 300) : null,
      ga4_organic_landing_pages: okd(lp) ? pick(lp.rows.slice().sort((a, b) => (b.sessions || 0) - (a.sessions || 0)), ['landingPage', 'sessions', 'engagedSessions', 'keyEvents'], 100) : null,
      url_inspection: insp && insp.rows ? insp.rows.slice(0, 40).map((r) => ({ url: r.url, error: r.error || null, verdict: r.verdict || null, coverage: r.coverage || null, robots: r.robots || null, googleCanonical: r.googleCanonical || null, userCanonical: r.userCanonical || null, richItems: (r.richItems || []).map((x) => ({ type: x.type, issues: x.issues })) })) : null,
      pagespeed: psi && psi.rows ? psi.rows.slice(0, 20).map((r) => ({ url: r.url, real_users: r.field ? { overall: r.field.overall, lcp_ms: r.field.lcp ? r.field.lcp.p75 : null } : null, lighthouse: r.lab ? r.lab.score : null })) : null,
    };
    return { data, loading, need };
  }
  const SCORE = { High: 80, Medium: 55, Low: 30 };
  function findTasks(c) {
    const g = gather(c);
    if (g.loading) return { tasks: [], need: g.need, loading: true };
    const d = g.data;
    if (!(d.search_console_pages || d.ga4_organic_landing_pages || d.url_inspection || d.pagespeed)) return { tasks: [], need: g.need, loading: false };
    const sig = c.pid + '|' + hashStr(JSON.stringify(d));
    let R = LLM[sig];
    if (!R) { const saved = ls.get('ag_llm:' + c.pid, null); if (saved && saved.sig === sig && saved.status === 'ok') R = LLM[sig] = saved; }
    if (!R) { R = LLM[sig] = { status: 'loading' }; runLLM(c, sig, d); }
    const tasks = (R.tasks || []).filter((t) => t && TYPE[t.agent] && t.page && t.task).map((t) => {
      const pri = SCORE[t.priority] ? t.priority : 'Medium';
      const est = typeof t.est === 'number' && t.est > 0 ? Math.round(t.est) : null;
      return { id: t.agent + ':' + String(t.type || 'task').replace(/[^a-z0-9-]/gi, '') + ':' + path(t.page), agent: t.agent, type: String(t.type || 'task'), page: t.page, task: t.task,
        evidence: t.evidence + (t.why ? ' · ' + t.why : ''), priority: pri, score: SCORE[pri] + (est ? Math.min(15, Math.log10(1 + est) * 5) : 0), est,
        draft: t.draft === 'meta' || t.draft === 'faq' ? t.draft : null, target: t.target || null };
    });
    const need = g.need.slice();
    if (R.status === 'error') need.unshift('Claude could not read the data: ' + R.error + ' — it retries when the data or period changes.');
    if (R.summary) need.unshift('Claude: ' + R.summary);
    return { tasks, need, loading: R.status === 'loading' };
  }
  async function runLLM(c, sig, data) {
    try {
      const r = await fetch('/api/settings?llm=tasks', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ domain: c.domain, data }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      LLM[sig] = { status: 'ok', sig, tasks: j.tasks || [], summary: j.summary || '', model: j.model, at: j.at };
      ls.set('ag_llm:' + c.pid, LLM[sig]);
      const S = load(c.pid); S.log.push({ at: new Date().toISOString(), by: 'Agent · Claude (' + (j.model || 'model') + ')', what: 'Read the data and proposed ' + (j.tasks || []).length + ' tasks' }); save(c.pid, S);
    } catch (e) { LLM[sig] = { status: 'error', error: e.message }; }
    render(true);
  }

  /* ---------- Claude drafts ---------- */
  const drafting = new Set();
  async function draftTasks(c, list) {
    const kind = list[0].draft;
    const items = list.map((t) => {
      const pq = gq(c, c.cur, ['query', 'page'], { rowLimit: 5000 });
      const qs = okd(pq) ? pq.rows.filter((r) => r.page === t.page).sort((a, b) => b.impressions - a.impressions).filter((r) => kind !== 'faq' || Q_RE.test(r.query)).slice(0, 15).map((r) => ({ q: r.query, clicks: r.clicks, impressions: r.impressions, position: r.position })) : [];
      return { page: /^https?:/.test(t.page) ? t.page : 'https://' + c.domain + t.page, queries: qs };
    });
    list.forEach((t) => drafting.add(t.id)); render(true);
    const S = load(c.pid);
    try {
      const r = await fetch('/api/ai', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'draft', kind, domain: String(c.domain || '').replace(/^www\./, ''), items }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      list.forEach((t, i) => {
        const it = j.items[i] || {};
        const rec = S.tasks[t.id] = Object.assign({}, S.tasks[t.id], { status: it.draft ? 'Drafted' : (S.tasks[t.id] || {}).status || 'Proposed', current: it.current || null, draft: it.draft || null, draftAt: new Date().toISOString(), draftModel: j.model, draftError: it.draft ? null : (it.current && it.current.error ? 'Could not read the page: ' + it.current.error : 'Claude returned no draft for this page') });
        S.log.push({ at: rec.draftAt, by: 'Agent · Claude (' + (j.model || 'model') + ')', what: (it.draft ? 'Drafted ' : 'No draft for ') + path(t.page) });
      });
    } catch (e) {
      list.forEach((t) => { S.tasks[t.id] = Object.assign({}, S.tasks[t.id], { draftError: e.message }); });
      S.log.push({ at: new Date().toISOString(), by: 'Claude', what: 'Draft failed: ' + e.message });
    }
    save(c.pid, S); list.forEach((t) => drafting.delete(t.id)); render(true);
  }

  /* ---------- verification (before vs after an applied change) ---------- */
  function verify(c, t, rec) {
    if (!rec.appliedAt || !c.gsc) return null;
    const day = rec.appliedAt.slice(0, 10);
    const today = iso(new Date(Date.now() - 2 * 864e5)); // GSC lags ~2 days
    const days = Math.floor((Date.parse(today) - Date.parse(day)) / 864e5);
    if (days < 14) return { wait: 14 - Math.max(0, days) };
    const n = Math.min(28, days);
    const url = /^https?:/.test(t.page) ? t.page : null; if (!url) return null;
    const f = [{ dim: 'page', op: 'equals', expr: url }];
    const a = G().load({ kind: 'gscr', id: c.gsc, start: addDays(day, -n), end: addDays(day, -1), dims: ['page'], filters: f, rowLimit: 10 });
    const b = G().load({ kind: 'gscr', id: c.gsc, start: addDays(day, 1), end: addDays(day, n), dims: ['page'], filters: f, rowLimit: 10 });
    if (!okd(a) || !okd(b)) return { loading: true };
    const s = (x) => x.rows.reduce((o, r) => ({ c: o.c + r.clicks, i: o.i + r.impressions, pw: o.pw + r.position * r.impressions }), { c: 0, i: 0, pw: 0 });
    const A = s(a), B = s(b);
    return { n, before: { clicks: A.c, ctr: div(A.c, A.i), pos: div(A.pw, A.i) }, after: { clicks: B.c, ctr: div(B.c, B.i), pos: div(B.pw, B.i) } };
  }

  /* ---------- rendering ---------- */
  const pill = (s) => `<span class="gf-pill ${s === 'Approved' || s === 'Applied' ? 'ok' : s === 'Rejected' ? 'bad' : s === 'Drafted' ? 'info' : 'warn'}">${esc(s)}</span>`;
  const priPill = (p) => `<span class="gf-pill ${p === 'High' ? 'bad' : p === 'Medium' ? 'warn' : 'info'}">${esc(p)}</span>`;
  const cc = (s, max) => `<span class="cc ${String(s || '').length > max ? 'bad' : ''}">${String(s || '').length}/${max}</span>`;
  function draftBox(t, rec) {
    const d = rec.draft || {}; const cur = rec.current || {};
    const ed = rec.edit || {};
    const val = (k) => (ed[k] != null ? ed[k] : d[k] || '');
    let h = `<div class="ag-draft">`;
    if (rec.draftError) h += `<p class="gf-note" style="color:var(--so-bad)">${esc(rec.draftError)}</p>`;
    if (t.draft === 'meta' && rec.draft) {
      h += `<div class="cur"><b>Current title:</b> ${esc(cur.title || '—')} · <b>Current meta:</b> ${esc(cur.meta_description || '—')}${cur.h1 ? ' · <b>H1:</b> ' + esc(cur.h1) : ''}</div>
        <label>Proposed title ${cc(val('title'), 60)}</label><textarea rows="1" data-ag-edit="title" data-id="${esc(t.id)}">${esc(val('title'))}</textarea>
        <label>Proposed meta description ${cc(val('meta_description'), 155)}</label><textarea rows="2" data-ag-edit="meta_description" data-id="${esc(t.id)}">${esc(val('meta_description'))}</textarea>
        ${d.h1 || ed.h1 ? `<label>Proposed H1</label><textarea rows="1" data-ag-edit="h1" data-id="${esc(t.id)}">${esc(val('h1'))}</textarea>` : ''}`;
    }
    if (t.draft === 'faq' && rec.draft) {
      const faq = ed.faq || (d.faq || []).map((x) => 'Q: ' + x.q + '\nA: ' + x.a).join('\n\n');
      h += `<label>Proposed FAQ (edit freely; "[needs input]" marks facts Claude could not confirm from the page)</label><textarea rows="8" data-ag-edit="faq" data-id="${esc(t.id)}">${esc(faq)}</textarea>`;
    }
    if (rec.draft) h += `<p class="gf-note"><b>Why:</b> ${esc(d.rationale || '')}${d.risk ? ' · <b>Check:</b> ' + esc(d.risk) : ''} · drafted by ${esc(rec.draftModel || 'Claude')} ${rec.draftAt ? 'on ' + esc(rec.draftAt.slice(0, 10)) : ''}</p>`;
    if (t.target) h += `<p class="gf-note"><b>Suggested 301 target:</b> ${esc(t.target)}</p>`;
    if (rec.note != null || true) h += `<label>Reviewer note</label><textarea rows="1" data-ag-edit="note" data-id="${esc(t.id)}" placeholder="Optional">${esc(rec.note || '')}</textarea>`;
    return h + '</div>';
  }
  function render(force) {
    const work = document.getElementById('so-work'); const X = window.SEO;
    if (!work || !X || !X.S || X.S.section !== SECTION || !G() || !G().ctx) { const o = document.getElementById('ag-sec'); if (o && (!X || !X.S || X.S.section !== SECTION)) o.remove(); return; }
    let c; try { c = G().ctx(); } catch (e) { c = null; } if (!c) return;
    // the agents replace the old Semrush rule-based action plan (hidden by CSS above); describe the menu accordingly
    const sec = X.SECTIONS && X.SECTIONS[SECTION]; const DESC = 'One AI agent finds, prioritises and drafts SEO tasks from Search Console, GA4, URL Inspection and PageSpeed; a person approves every change.';
    if (sec && sec.desc !== DESC) { sec.desc = DESC; const p = document.querySelector('#sec-actions .so-sec-head p'); if (p) p.textContent = DESC; }
    const focus = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.agEdit ? { id: document.activeElement.dataset.id, k: document.activeElement.dataset.agEdit, s: document.activeElement.selectionStart } : null;
    if (focus && !force) return; // don't redraw while someone is typing in a draft
    const F = findTasks(c); const S = load(c.pid);
    const all = F.tasks.map((t) => Object.assign({}, t, { rec: S.tasks[t.id] || {} }));
    // keep decided tasks whose evidence disappeared this period (so approvals are not lost)
    Object.entries(S.tasks).forEach(([id, rec]) => { if (!all.find((t) => t.id === id) && rec.snap && (rec.external || (rec.status && rec.status !== 'Proposed'))) all.push(Object.assign({}, rec.snap, { rec, stale: !rec.external })); });
    const status = (t) => t.rec.status || 'Proposed';
    const counts = {}; AGENTS.forEach((a) => (counts[a.id] = 0));
    all.forEach((t) => { if (!['Applied', 'Rejected'].includes(status(t))) counts[t.agent]++; });
    counts.approve = all.filter((t) => ['Drafted', 'Approved'].includes(status(t))).length;
    counts.verify = all.filter((t) => status(t) === 'Applied').length;
    let rows = all.slice();
    if (UI.agent !== 'all') rows = rows.filter((t) => t.agent === UI.agent);
    if (UI.status === 'open') rows = rows.filter((t) => !['Applied', 'Rejected'].includes(status(t)));
    else if (UI.status !== 'all') rows = rows.filter((t) => status(t) === UI.status);
    if (UI.pri !== 'all') rows = rows.filter((t) => t.priority === UI.pri);
    const q = UI.q.trim().toLowerCase(); if (q) rows = rows.filter((t) => (t.page + ' ' + t.task + ' ' + t.evidence).toLowerCase().includes(q));
    rows.sort((a, b) => b.score - a.score);

    const byType = {}; Object.keys(TYPE).forEach((k) => (byType[k] = 0));
    all.forEach((t) => { if (!['Applied', 'Rejected'].includes(status(t)) && byType[t.agent] != null) byType[t.agent]++; });
    const openN = all.filter((t) => !['Applied', 'Rejected'].includes(status(t))).length;
    const stat = (n, l) => `<div class="ag-a"><span class="n">${fN(n)}</span><span class="r">${esc(l)}</span></div>`;
    const roster = `<div class="ag-roster">${stat(openN, 'open tasks')}${stat(counts.approve, 'awaiting your decision')}${stat(all.filter((t) => status(t) === 'Approved').length, 'approved, not yet applied')}${stat(counts.verify, 'applied, being checked')}</div>
      <p class="gf-note">Open tasks by type: ${Object.keys(TYPE).map((k) => esc(TYPE[k]) + ' ' + fN(byType[k])).join(' · ')} · Applying to Shopify is not connected yet: approved changes are exported as CSV.</p>`;
    const needs = F.need.length ? `<ul class="gf-ins">${F.need.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
    const head = `<div class="gf-card" id="ag-roster"><div class="gf-h"><div><h3>Opportunities & Actions Agent<span class="gf-src">Search Console</span><span class="gf-src">GA4</span><span class="gf-src">Claude</span></h3><p>Claude reads your Google data, decides which SEO tasks matter and how urgent they are, and drafts the copy; nothing changes on the site until a person approves it and applies it. ${F.loading ? 'Claude is reading your data…' : ''}</p></div></div>${roster}${needs}</div>`;

    const opt = (v, l, cur) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`;
    const tools = `<div class="ag-tools">
      <select data-ag-ui="agent" aria-label="Task type">${opt('all', 'All task types', UI.agent)}${Object.keys(TYPE).map((k) => opt(k, TYPE[k], UI.agent)).join('')}</select>
      <select data-ag-ui="status" aria-label="Status">${opt('open', 'Open tasks', UI.status)}${opt('all', 'All statuses', UI.status)}${STATUSES.map((s) => opt(s, s, UI.status)).join('')}</select>
      <select data-ag-ui="pri" aria-label="Priority">${opt('all', 'All priorities', UI.pri)}${['High', 'Medium', 'Low'].map((s) => opt(s, s, UI.pri)).join('')}</select>
      <input data-ag-ui="q" placeholder="Search page or task" value="${esc(UI.q)}" aria-label="Search tasks">
      <button class="gf-btn pri" data-ag-act="draft-top">Draft top 5 with Claude</button>
      <button class="gf-btn" data-ag-act="csv">Export approved (CSV)</button>
      <button class="gf-btn" data-ag-act="export">Export queue</button>
      <label class="gf-btn" style="cursor:pointer">Import queue<input type="file" accept="application/json" data-ag-act="import" hidden></label></div>`;
    const tr = rows.slice(0, 150).map((t) => {
      const s = status(t); const r = t.rec; const isOpen = UI.open === t.id;
      const v = s === 'Applied' ? verify(c, t, r) : null;
      const vtxt = v ? (v.wait ? `Results in ${v.wait} day${v.wait === 1 ? '' : 's'}` : v.loading ? 'Checking…' : `Clicks ${fN(v.before.clicks)} → ${fN(v.after.clicks)} · CTR ${fP(v.before.ctr)} → ${fP(v.after.ctr)} (${v.n} days each side)`) : '';
      const busy = drafting.has(t.id);
      const btns = [
        t.draft && !['Applied', 'Rejected'].includes(s) ? `<button class="gf-btn" data-ag-act="draft" data-id="${esc(t.id)}" ${busy ? 'disabled' : ''}>${busy ? 'Drafting…' : r.draft ? 'Redraft' : 'Draft'}</button>` : '',
        `<button class="gf-btn" data-ag-act="toggle" data-id="${esc(t.id)}">${isOpen ? 'Close' : 'Review'}</button>`,
        ['Proposed', 'Drafted'].includes(s) ? `<button class="gf-btn pri" data-ag-act="approve" data-id="${esc(t.id)}">Approve</button>` : '',
        ['Proposed', 'Drafted', 'Approved'].includes(s) ? `<button class="gf-btn" data-ag-act="reject" data-id="${esc(t.id)}">Reject</button>` : '',
        s === 'Approved' ? `<button class="gf-btn" data-ag-act="applied" data-id="${esc(t.id)}">Mark applied</button>` : '',
        ['Approved', 'Applied', 'Rejected'].includes(s) ? `<button class="gf-btn" data-ag-act="reopen" data-id="${esc(t.id)}">Reopen</button>` : '',
      ].join('');
      return `<tr class="ag-row"><td>${priPill(t.priority)}${t.est ? `<div class="gf-note" style="margin:2px 0 0" title="Estimated extra clicks; see the note under the table">~${fN(t.est)} clicks</div>` : ''}</td><td>${esc(TYPE[t.agent] || '')}</td>
        <td class="t"><b>${esc(t.task)}</b><div class="gf-note" style="margin:2px 0 0">${esc(path(t.page))}${t.stale ? ' · no longer flagged this period' : ''}</div></td>
        <td class="ev">${esc(t.evidence)}${vtxt ? `<div style="margin-top:4px;color:var(--so-fg)"><b>Verification:</b> ${esc(vtxt)}</div>` : ''}</td>
        <td>${pill(s)}${r.by ? `<div class="gf-note" style="margin:2px 0 0">${esc(r.by)}</div>` : ''}</td><td><div class="ag-btns">${btns}</div></td></tr>
        ${isOpen ? `<tr><td colspan="6">${draftBox(t, r)}</td></tr>` : ''}`;
    }).join('');
    const table = rows.length ? `<div class="gf-scroll" style="max-height:none"><table class="gf-tbl"><thead><tr><th>Priority</th><th>Type</th><th>Task</th><th>Evidence</th><th>Status</th><th></th></tr></thead><tbody>${tr}</tbody></table></div>` : `<div class="gf-empty">${F.loading ? 'Agents are reading your data…' : 'No tasks match these filters.'}</div>`;
    const queue = `<div class="gf-card" id="ag-queue"><div class="gf-h"><div><h3>Approval queue<span class="gf-src">Human in the loop</span></h3><p>Period ${esc(c.cur.start)} – ${esc(c.cur.end)}${c.cmp ? ' vs ' + esc(c.cmp.start) + ' – ' + esc(c.cmp.end) : ''} · ${fN(rows.length)} task${rows.length === 1 ? '' : 's'} shown · "~clicks" = Claude's estimate of extra clicks per period if the task is done, based on the figures in the evidence; an estimate, not a forecast</p></div></div>${tools}${table}
      <p class="gf-note">Approve = a person accepts the change. Mark applied = it is live on the site (the agent then compares clicks and CTR 28 days before and after). The queue and decisions are stored in this browser; use Export queue to share or back up.</p></div>`;
    const log = S.log.length ? `<div class="gf-card" id="ag-log"><div class="gf-h"><div><h3>Activity log</h3><p>Who did what, newest first</p></div></div><ol class="ag-log" reversed>${S.log.slice(-30).reverse().map((l) => `<li>${esc(l.at.slice(0, 16).replace('T', ' '))} · ${esc(l.by)} · ${esc(l.what)}</li>`).join('')}</ol></div>` : '';
    const html = `<div class="gf-wrap">${head}${queue}${log}</div>`;
    let n = document.getElementById('ag-sec');
    const sig = html.length + ':' + html.slice(-400) + html.slice(0, 200);
    if (n && n.dataset.sig === sig && n.parentNode === work && work.firstElementChild === n) return;
    if (!n) { n = document.createElement('div'); n.id = 'ag-sec'; }
    n.innerHTML = html; n.dataset.sig = sig;
    if (n.parentNode !== work || work.firstElementChild !== n) work.insertBefore(n, work.firstChild);
    if (focus) { const el = n.querySelector(`[data-ag-edit="${focus.k}"][data-id="${CSS.escape(focus.id)}"]`); if (el) { el.focus(); try { el.setSelectionRange(focus.s, focus.s); } catch (e) { /* ignore */ } } }
  }
  let tm = 0;
  new MutationObserver(() => { clearTimeout(tm); tm = setTimeout(() => render(false), 60); }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(() => render(false), 1500);

  /* ---------- events ---------- */
  const ctxNow = () => { try { return G() && G().ctx(); } catch (e) { return null; } };
  function setStatus(c, id, status, what) {
    const S = load(c.pid); const F = findTasks(c); const t = F.tasks.find((x) => x.id === id) || (S.tasks[id] && S.tasks[id].snap);
    const rec = S.tasks[id] = Object.assign({}, S.tasks[id], { status, by: who + ' · ' + new Date().toISOString().slice(0, 10) });
    if (t) rec.snap = { id: t.id, agent: t.agent, type: t.type, page: t.page, task: t.task, evidence: t.evidence, priority: t.priority, score: t.score, est: t.est, draft: t.draft, target: t.target };
    if (status === 'Applied') rec.appliedAt = new Date().toISOString();
    if (status === 'Proposed') { delete rec.appliedAt; }
    S.log.push({ at: new Date().toISOString(), by: who, what: what + ' ' + path(t ? t.page : id) });
    save(c.pid, S); render(true);
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-ag-act]'); if (!b || b.tagName === 'INPUT') return;
    const c = ctxNow(); if (!c) return; const id = b.dataset.id; const act = b.dataset.agAct;
    if (act === 'toggle') { UI.open = UI.open === id ? '' : id; ls.set('ag_ui', UI); render(true); return; }
    if (act === 'approve') return setStatus(c, id, 'Approved', 'Approved');
    if (act === 'reject') return setStatus(c, id, 'Rejected', 'Rejected');
    if (act === 'applied') return setStatus(c, id, 'Applied', 'Marked applied');
    if (act === 'reopen') return setStatus(c, id, 'Proposed', 'Reopened');
    if (act === 'draft' || act === 'draft-top') {
      const F = findTasks(c); const S = load(c.pid);
      let list = act === 'draft' ? F.tasks.filter((t) => t.id === id) : F.tasks.filter((t) => t.draft === 'meta' && !(S.tasks[t.id] && S.tasks[t.id].draft) && !['Approved', 'Applied', 'Rejected'].includes((S.tasks[t.id] || {}).status)).sort((a, b) => b.score - a.score).slice(0, 5);
      if (!list.length) { b.textContent = 'Nothing new to draft'; setTimeout(() => render(true), 1500); return; }
      list.forEach((t) => { const rec = S.tasks[t.id] = Object.assign({}, S.tasks[t.id]); rec.snap = { id: t.id, agent: t.agent, type: t.type, page: t.page, task: t.task, evidence: t.evidence, priority: t.priority, score: t.score, est: t.est, draft: t.draft, target: t.target }; });
      save(c.pid, S);
      if (act === 'draft') { UI.open = id; ls.set('ag_ui', UI); }
      draftTasks(c, list); return;
    }
    if (act === 'csv') {
      const S = load(c.pid); const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      const rows = Object.entries(S.tasks).filter(([, r]) => r.status === 'Approved' || r.status === 'Applied').map(([tid, r]) => { const t = r.snap || { id: tid }; const d = Object.assign({}, r.draft || {}, r.edit || {}); return [t.page, TYPE[t.agent] || '', t.task, r.status, d.title || '', d.meta_description || '', d.h1 || '', d.faq || (r.draft && r.draft.faq ? r.draft.faq.map((x) => 'Q: ' + x.q + ' A: ' + x.a).join(' | ') : ''), t.target || '', r.note || '', r.by || '', r.appliedAt || '']; });
      const csv = ['Page,Type,Task,Status,New title,New meta description,New H1,FAQ,301 target,Reviewer note,Decided by,Applied at'].concat(rows.map((r) => r.map(q).join(','))).join('\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'approved-changes-' + c.domain + '.csv'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); return;
    }
    if (act === 'export') {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ property: c.pid, exportedAt: new Date().toISOString(), queue: load(c.pid) }, null, 2)], { type: 'application/json' })); a.download = 'agent-queue-' + c.domain + '.json'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    }
  });
  document.addEventListener('change', (e) => {
    const t = e.target; const c = ctxNow(); if (!c || !t) return;
    if (t.dataset && t.dataset.agUi && t.tagName === 'SELECT') { UI[t.dataset.agUi] = t.value; ls.set('ag_ui', UI); render(true); }
    if (t.dataset && t.dataset.agAct === 'import' && t.files && t.files[0]) {
      t.files[0].text().then((txt) => {
        let j; try { j = JSON.parse(txt); } catch (err) { alert('Not a valid queue file.'); return; }
        if (!j || !j.queue || j.property !== c.pid) { alert('This file is for ' + (j && j.property ? j.property : 'another property') + ', not ' + c.pid + '.'); return; }
        const S = load(c.pid); Object.entries(j.queue.tasks || {}).forEach(([k, v]) => { if (!S.tasks[k]) S.tasks[k] = v; }); S.log = S.log.concat(j.queue.log || []).sort((a, b) => (a.at < b.at ? -1 : 1));
        S.log.push({ at: new Date().toISOString(), by: who, what: 'Imported queue (' + Object.keys(j.queue.tasks || {}).length + ' tasks)' }); save(c.pid, S); render(true);
      });
    }
  });
  // other agents (Competitor Analysis agent, Dashboard assistant) propose tasks here; a person still approves each one
  window.SEOAGQ = {
    add(pid, t, by) {
      if (!pid || !t || !t.id || !t.task) return false;
      const S = load(pid); if (S.tasks[t.id] && S.tasks[t.id].status && S.tasks[t.id].status !== 'Proposed') return true;
      const pri = ['High', 'Medium', 'Low'].includes(t.priority) ? t.priority : 'Medium';
      const agent = TYPE[t.agent] ? t.agent : 'content';
      S.tasks[t.id] = Object.assign({}, S.tasks[t.id], { status: 'Proposed', external: by || 'Another agent', snap: { id: t.id, agent, type: t.type || 'external', page: String(t.page || '/').slice(0, 500), task: String(t.task).slice(0, 300), evidence: String(t.evidence || '').slice(0, 600), priority: pri, score: pri === 'High' ? 70 : pri === 'Medium' ? 50 : 30, est: null, draft: null } });
      S.log.push({ at: new Date().toISOString(), by: by || 'Another agent', what: 'Proposed: ' + String(t.task).slice(0, 120) });
      save(pid, S); try { render(true); } catch (e) { /* not on this menu */ }
      return true;
    },
    list(pid) { const c = ctxNow(); if (!c) return []; try { return findTasks(c).tasks.map((t) => ({ priority: t.priority, type: TYPE[t.agent], page: t.page, task: t.task, evidence: t.evidence, status: (load(c.pid).tasks[t.id] || {}).status || 'Proposed' })); } catch (e) { return []; } },
  };
  document.addEventListener('input', (e) => {
    const t = e.target; if (!t || !t.dataset) return; const c = ctxNow(); if (!c) return;
    if (t.dataset.agUi === 'q') { UI.q = t.value; ls.set('ag_ui', UI); clearTimeout(t._t); t._t = setTimeout(() => render(true), 300); return; }
    if (t.dataset.agEdit) {
      const S = load(c.pid); const rec = S.tasks[t.dataset.id] = Object.assign({}, S.tasks[t.dataset.id]);
      if (t.dataset.agEdit === 'note') rec.note = t.value; else rec.edit = Object.assign({}, rec.edit, { [t.dataset.agEdit]: t.value });
      save(c.pid, S);
      const lab = t.previousElementSibling && t.previousElementSibling.querySelector && t.previousElementSibling.querySelector('.cc');
      if (lab) { const max = t.dataset.agEdit === 'title' ? 60 : 155; lab.textContent = t.value.length + '/' + max; lab.classList.toggle('bad', t.value.length > max); }
    }
  });
})();
