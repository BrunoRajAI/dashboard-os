/* SEO OS — Dashboard assistant as a working bot agent (added 2026-10-26). Loads after ai.js and tsroute.js.
   Requests that need data, analysis or actions go to a Claude tool-use loop (api/ai.js mode "agent"): Claude picks tools,
   this page runs them against the real dashboard and sends the results back, for up to MAX_STEPS rounds.
   Tools: change property / dates / comparison / menu / filters / goal, read the current view, query Search Console and
   GA4, URL Inspection, PageSpeed, run the Competitor Analysis agent, Semrush gaps (approval), list opportunities,
   propose tasks for the approval queue (approval), build the HTML report, explain a metric.
   Short view commands ("last 90 days", "show keywords") still run instantly with the built-in rule-based parser (no
   Claude call). Every step is shown in the chat; a person approves anything that spends Semrush units or adds tasks;
   nothing is ever published to the website. */
(function () {
  'use strict';
  const MAX_STEPS = 8;
  const API_MS = 70000, DATA_MS = 60000, TOOL_MS = 120000, LONG_TOOL_MS = 240000, RUN_MS = 300000;
  const LONG_TOOLS = { run_competitor_analysis: 1, run_semrush_gap: 1 };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const md = (t) => {
    let html = '', inList = false; const inl = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    String(t || '').split(/\r?\n/).forEach((ln) => {
      const b = ln.match(/^\s*[-•*]\s+(.*)$/) || ln.match(/^\s*\d+[.)]\s+(.*)$/);
      if (b) { if (!inList) { html += '<ul>'; inList = true; } html += '<li>' + inl(b[1]) + '</li>'; return; }
      if (inList) { html += '</ul>'; inList = false; }
      if (ln.trim()) html += '<p>' + inl(ln.trim().replace(/^#+\s*/, '')) + '</p>';
    });
    if (inList) html += '</ul>';
    return '<div class="ai-ans">' + html + '</div>';
  };
  const css = `.agb-steps{display:flex;flex-direction:column;gap:3px;margin:4px 0 6px;font-size:11.5px}
.agb-step{display:flex;gap:6px;align-items:flex-start}.agb-step .i{width:14px;flex:none;text-align:center}.agb-step.ok .i{color:var(--color-ok,#1f7a4d)}.agb-step.err .i{color:var(--color-bad,#b3261e)}
.agb-step.wait{border:1px solid var(--so-line,#ddd);border-radius:8px;padding:6px 8px;flex-direction:column}.agb-step .why{color:var(--color-fg-muted,#666)}
.agb-step button{font:600 11.5px var(--font-anthropic-sans,system-ui);border-radius:7px;padding:3px 9px;cursor:pointer;border:1px solid var(--so-line,#ccc);background:transparent;color:inherit;margin-right:6px}
.agb-step button.ok{background:var(--so-s1,#2482AB);border-color:var(--so-s1,#2482AB);color:#fff}
.agb-badge{display:inline-flex;font-size:10.5px;font-weight:600;padding:2px 7px;border-radius:999px;background:color-mix(in srgb,var(--so-s1,#2482AB) 14%,transparent);color:var(--so-s1,#2482AB)}
.agb-spin{display:inline-block;width:10px;height:10px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:agbspin .8s linear infinite;vertical-align:-1px}
@keyframes agbspin{to{transform:rotate(360deg)}}
.agb-run{display:flex;align-items:center;gap:8px;font-size:11.5px;color:var(--color-fg-muted,#666);margin:4px 0}.agb-run button,.agb-retry{font:600 11px var(--font-anthropic-sans,system-ui);border-radius:7px;padding:2px 9px;cursor:pointer;border:1px solid var(--so-line,#ccc);background:transparent;color:inherit}
.agb-note{font-size:11.5px;color:var(--color-bad,#b3261e);padding:4px 2px}@media (prefers-reduced-motion:reduce){.agb-spin{animation:none}}.so[data-motion="off"] .agb-spin{animation:none}`;
  const st = document.createElement('style'); st.id = 'agb-css'; st.textContent = css; document.head.appendChild(st);

  const SEO = () => window.SEO;
  const ready = () => !!(SEO() && SEO().S && SEO().act && SEO().chat && SEO().curModel && window.dash);
  let status = null; // /api/ai GET
  const CONVO = {}; // pid -> Anthropic-format messages (this page session only)
  const WAIT = {}; // approval id -> resolve
  let busy = false;

  let RUN = null; // { ctrl, cancelled } for the run in progress
  // fetch with a time limit; also aborted by the Stop button
  async function post(url, body, ms) {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
    const run = RUN; const onStop = () => ctrl.abort(); if (run) run.aborts.add(onStop);
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body), signal: ctrl.signal });
      let j = null; try { j = await r.json(); } catch (e) { /* ignore */ }
      if (!r.ok) {
        const msg = (j && j.error) || (r.status === 504 ? 'The server took too long (timeout). Try a narrower request.' : 'Request failed (HTTP ' + r.status + ')');
        const e = new Error(msg); e.code = j && j.code; throw e;
      }
      if (!j) throw new Error('The server returned an empty response.');
      return j;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error(run && run.cancelled ? 'Stopped.' : 'No answer after ' + Math.round(ms / 1000) + ' s — the request timed out.');
      throw e;
    } finally { clearTimeout(t); if (run) run.aborts.delete(onStop); }
  }
  const api = (body) => post('/api/ai', body, API_MS);
  const data = (body) => post('/api/google/data', body, DATA_MS);
  const withTimeout = (p, ms, label) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(label + ' did not finish within ' + Math.round(ms / 1000) + ' s.')), ms);
    const run = RUN; const onStop = () => { clearTimeout(t); reject(new Error('Stopped.')); }; if (run) run.aborts.add(onStop);
    Promise.resolve(p).then((v) => { clearTimeout(t); if (run) run.aborts.delete(onStop); resolve(v); }, (e) => { clearTimeout(t); if (run) run.aborts.delete(onStop); reject(e); });
  });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const gctx = () => { try { return window.SEOGF && window.SEOGF.ctx(); } catch (e) { return null; } };
  const sections = () => { const X = SEO(); return Object.getOwnPropertyNames(X.SECTIONS || {}).filter((k) => X.SECTIONS[k] && X.SECTIONS[k].label).map((k) => ({ key: k, label: X.SECTIONS[k].label })); };

  /* ---------- context sent with every turn (small; details come from tools) ---------- */
  function kpis(limit) {
    const X = SEO(), m = X.curModel; const out = [];
    Object.keys(X.DEF || {}).forEach((k) => {
      let o; try { o = X.kpi(m, k); } catch (e) { return; }
      if (!o || !o.available) return; const d = o.delta || {};
      out.push({ key: k, label: o.d.label, value: o.g.value, compare: o.g.cmp == null ? null : o.g.cmp, change_pct: d.ok && d.pct != null ? d.pct : null, better: o.d.better, period: o.g.curLabel || null });
    });
    return limit ? out.slice(0, limit) : out;
  }
  function context() {
    const X = SEO(), S = X.S, m = X.curModel, P = window.dash.params(); const c = gctx();
    const comp = window.SEOCOMP && window.SEOCOMP.configured ? window.SEOCOMP.configured() : null;
    return {
      today: new Date().toISOString().slice(0, 10),
      property: m.prop ? { id: m.prop.pid, name: m.prop.name, domain: m.prop.domain } : null,
      properties: (X.properties(S.custom, S.overrides) || []).slice(0, 30).map((p) => ({ id: p.pid, name: p.name, domain: p.domain })),
      section: S.section, sections: sections(), goal: S.goal, goals: Object.keys(X.GOALS || {}),
      filters: (X.filterLabels && X.filterLabels()) || [],
      period: { start: P.start, end: P.end, compare_start: P.cmp_start || null, compare_end: P.cmp_end || null },
      connected: { search_console: !!(c && c.gsc), ga4: !!(c && c.ga4), claude: true, semrush_key: 'server-side (units may be exhausted)' },
      competitor_agent: comp ? { your_page: comp.mine, competitors: (comp.list || []).map((x) => x.url), keyword: comp.kw || null, semrush_enabled: !!comp.sem } : null,
      kpis: kpis(14),
    };
  }

  /* ---------- tools (run in this page) ---------- */
  const A = () => SEO().act;
  const applied = async (r) => { SEO().render(); await sleep(400); return Object.assign({ ok: r && r.ok !== false }, r && r.msg ? { result: r.msg } : {}); };
  const TOP = 15;
  const BAD_FIELD = /e-?mail|phone|token|api_?key|password|secret|ga4_property|gsc_property/i; // "keyword" columns are kept
  const rowsOf = (rows, n) => (rows || []).slice(0, n || TOP).map((r) => { const o = {}; Object.keys(r || {}).slice(0, 16).forEach((k) => { if (BAD_FIELD.test(k)) return; const v = r[k]; if (v == null || v === '') return; o[k] = typeof v === 'string' ? v.slice(0, 140) : typeof v === 'number' ? Math.round(v * 1000) / 1000 : v; }); return o; });
  const per = (input) => { const c = gctx(); return !c ? null : input && input.period === 'comparison' ? c.cmp : c.cur; };
  const pretty = (name, i) => {
    i = i || {};
    switch (name) {
      case 'select_property': return 'Switch property → ' + i.property_id;
      case 'set_date_range': return 'Set period → ' + (i.preset || (i.start + ' to ' + i.end));
      case 'set_comparison': return 'Set comparison → ' + i.mode + (i.start ? ' ' + i.start + ' to ' + i.end : '');
      case 'open_section': return 'Open menu → ' + ((SEO().SECTIONS[i.section] || {}).label || i.section);
      case 'set_filters': return 'Apply filters ' + JSON.stringify(i);
      case 'query_search_console': return 'Query Search Console by ' + (i.dims || []).join(' + ') + (i.query_contains ? ' (queries containing "' + i.query_contains + '")' : '') + (i.page_contains ? ' (pages containing "' + i.page_contains + '")' : '');
      case 'query_ga4': return 'Query GA4: ' + (i.metrics || []).join(', ') + ' by ' + (i.dims || []).join(' + ') + (i.channel ? ' (' + i.channel + ')' : '');
      case 'query_clarity': return i.status_only ? 'Check Microsoft Clarity connection' : 'Query Microsoft Clarity: last ' + (i.days || 1) + ' day(s)' + ((i.dims || []).length ? ' by ' + i.dims.join(' + ') : ' overview') + (i.fresh ? ' (fresh)' : '');
      case 'inspect_urls': return 'URL Inspection on ' + (i.urls || []).length + ' URL(s)';
      case 'run_pagespeed': return 'PageSpeed (' + (i.strategy || 'mobile') + ') → ' + i.url;
      case 'run_competitor_analysis': return 'Run Competitor Analysis agent' + ((i.competitor_urls || []).length ? ' vs ' + i.competitor_urls.length + ' page(s)' : '');
      case 'run_semrush_gap': return 'Semrush keyword & backlink gap';
      case 'create_task': return 'Propose task: ' + (i.task || '');
      default: return name.replace(/_/g, ' ');
    }
  };
  const NEEDS_OK = {
    run_semrush_gap: (i) => { const comp = window.SEOCOMP && window.SEOCOMP.configured(); const n = comp ? new Set((comp.list || []).map((x) => { try { return new URL(x.url).hostname; } catch (e) { return x.url; } })).size : 0; const lim = Math.max(10, Math.min(100, +i.limit || 30)); return 'Spends Semrush API units: about ' + ((n + 1) * 10 + lim * 80).toLocaleString('en-US') + ' for organic reports plus backlink report units, for ' + n + ' competitor domain(s). Also re-runs the competitor comparison and its Claude plan.'; },
    create_task: (i) => 'Adds to the Opportunities & Actions approval queue as "Proposed" (' + (i.priority || 'Medium') + ', ' + (i.type || 'content') + '). Evidence: ' + (i.evidence || '—'),
  };
  /* Data tools use the shared report core (window.RCORE): the same spec validation, query builders, header-based
     mapping and evidence rules as chat reports; totals and rankings are computed on the complete result by the server
     before rows are cut, and every result carries row counts and a truncation label. */
  async function coreQuery(tool, input, c) {
    const R = window.RCORE; if (!R || !R.agentQuerySpec) return { error: 'The shared report core has not loaded; reload the page.' };
    const p = c.p || {}; const q = R.agentQuerySpec(tool, input, { site: { pid: c.pid, domain: c.domain, name: p.name || c.domain }, ids: { ga4: c.ga4, gsc: c.gsc }, view: { cur: c.cur, cmp: c.cmp }, today: null });
    if (!q.ok) return { error: q.errors.join(' ') };
    const j = await data({ kind: 'report', purpose: 'agent', spec: q.spec, evidenceOpts: { limit: Math.min(50, +input.limit || 25), sortBy: input.order_by && input.order_by !== 'clicks' && tool === 'query_ga4' ? input.order_by : undefined } });
    if (!j || !j.evidence) return { error: (j && j.error) || 'No result.' };
    const ev = j.evidence; if (q.warnings.length || (j.warnings || []).length) ev.warnings = q.warnings.concat(j.warnings || []);
    return ev;
  }
  async function runTool(name, i) {
    const X = SEO(); const c = gctx();
    switch (name) {
      case 'select_property': return applied(A().select_property(String(i.property_id || '')));
      case 'set_date_range': return applied(A().set_date_range(i.preset ? { preset: i.preset } : { start: i.start, end: i.end }));
      case 'set_comparison': return applied(A().set_comparison(i.mode === 'custom' ? { mode: 'custom', start: i.start, end: i.end } : { mode: i.mode }));
      case 'open_section': { const r = A().show_section(String(i.section || ''), { noUndo: true }); try { document.getElementById('so-work').scrollIntoView({ block: 'start' }); } catch (e) { /* ignore */ } return applied(r); }
      case 'set_filters': { const f = {}; ['brand', 'intent', 'posMin', 'posMax', 'question', 'topic', 'page', 'text'].forEach((k) => { if (i[k] != null) f[k] = i[k]; }); return applied(A().set_filters(f)); }
      case 'clear_filters': { ['brand', 'intent', 'pos', 'question', 'aio', 'topic', 'page', 'text'].forEach((k) => { try { A().clear_filter(k); } catch (e) { /* ignore */ } }); return applied({ ok: true, msg: 'Filters cleared.' }); }
      case 'set_goal': return applied(A().set_goal(String(i.goal || '')));
      case 'explain_metric': { const D = X.DEF && X.DEF[i.key]; return D ? { label: D.label, definition: D.def, calculation: D.calc, why: D.why, limits: D.limits } : { error: 'Unknown metric key' }; }
      case 'get_view_data': {
        await sleep(300); const m = X.curModel; const src = {};
        [...(m.need || [])].forEach((id) => { if (['property_settings', 'projects', 'campaigns'].includes(id)) return; const s = m.get(id); if (!s) return; const n = (s.rows || []).length; const top = s.status === 'ok' ? rowsOf(s.rows) : []; src[id] = { status: s.status, rows_loaded: n, rows_listed: top.length, truncated: n > top.length, label: n > top.length ? 'Sample: the first ' + top.length + ' of ' + n + ' loaded rows, in the order the view loaded them. Not the complete dataset; use query_ga4 / query_search_console for totals and rankings.' : 'All ' + n + ' loaded rows are listed.', top_rows: top }; });
        const out = { section: X.S.section, period: window.dash.params().start + ' to ' + window.dash.params().end, kpis: kpis(), kpis_source: 'dashboard view calculations', sources: src, note: 'Semrush sources are third-party estimates; Search Console / GA4 are first-party.' };
        // period totals through the shared report core (same queries as reports)
        if (c && (c.ga4 || c.gsc) && window.RCORE) {
          const parts = [];
          if (c.ga4) parts.push(['ga4', coreQuery('query_ga4', { dims: [], metrics: ['sessions'] }, c)]);
          if (c.gsc) parts.push(['gsc', coreQuery('query_search_console', { dims: ['date'], limit: 1 }, c)]);
          out.verified_totals = {};
          for (const [k, pr] of parts) { try { const ev = await pr; out.verified_totals[k] = ev.error ? { error: ev.error } : k === 'ga4' ? { source: ev.source, periods: ev.periods, totals: ev.totals, basis: ev.totals_basis } : { source: ev.source, periods: ev.periods, totals: ev.search_console && ev.search_console.totals, basis: ev.search_console && ev.search_console.totals_basis }; } catch (e) { out.verified_totals[k] = { error: e.message }; } }
          out.verified_totals_note = 'Period totals from the shared report core (dedicated no-dimension queries). If a dashboard KPI differs, use these and mention the difference.';
        }
        return out;
      }
      case 'query_clarity': {
        const d = c && c.domain; if (!d) return { error: 'Choose a property first.' };
        const dims = Array.isArray(i.dims) ? i.dims.slice(0, 3) : [];
        const qs = new URLSearchParams({ domain: d }); if (i.status_only) qs.set('status', '1'); else { qs.set('days', String([1, 2, 3].includes(+i.days) ? +i.days : 1)); if (dims.length) qs.set('dims', dims.join(',')); if (i.fresh) qs.set('fresh', '1'); }
        const r = await fetch('/api/clarity?' + qs, { credentials: 'same-origin', headers: { 'X-SEOOS-Property': d } }); const j = await r.json().catch(() => ({}));
        if (!r.ok) return { error: j.error || 'Clarity request failed (' + r.status + ').', code: j.code, quota: j.quota };
        if (i.status_only) return { domain: j.domain, connected: !!j.token, token_source: j.token, quota: j.quota, cached_views: j.cachedViews };
        // shortcut: 25 rows per metric keeps the tool result small; rows_total says how many Clarity returned
        const metrics = (j.metrics || []).map((m) => ({ metric: m.name, rows_total: (m.rows || []).length, rows: (m.rows || []).slice(0, 25), truncated: (m.rows || []).length > 25 }));
        return { source: 'Microsoft Clarity Data Export API (first-party)', domain: j.domain, period: 'last ' + j.days + ' day(s) up to ' + j.retrievedAt, dims: j.dims, cached: !!j.cached, stale: !!j.stale, note: j.note, quota: j.quota, metrics };
      }
      case 'query_search_console': {
        if (!c || !c.gsc) return { error: 'No Search Console property is linked to this dashboard property.' };
        return coreQuery('query_search_console', i, c);
      }
      case 'query_ga4': {
        if (!c || !c.ga4) return { error: 'No GA4 property is linked to this dashboard property.' };
        return coreQuery('query_ga4', i, c);
      }
      case 'inspect_urls': {
        if (!c || !c.gsc) return { error: 'No Search Console property is linked.' };
        const j = await data({ kind: 'gscinsp', id: c.gsc, urls: (i.urls || []).slice(0, 5) });
        return { source: j.source, rows: j.rows.map((r) => ({ url: r.url, error: r.error, verdict: r.verdict, coverage: r.coverage, indexing: r.indexing, robots: r.robots, lastCrawl: r.lastCrawl, googleCanonical: r.googleCanonical, userCanonical: r.userCanonical, rich: r.rich, richItems: r.richItems })) };
      }
      case 'run_pagespeed': {
        const j = await data({ kind: 'psi', url: String(i.url || ''), strategy: i.strategy === 'desktop' ? 'desktop' : 'mobile' });
        return { url: j.url, strategy: j.strategy, lab: j.lab, field: j.field, origin_field: j.origin, source: j.source };
      }
      case 'run_competitor_analysis': {
        if (!window.SEOCOMP) return { error: 'The Competitor Analysis menu is not loaded.' };
        const comp = window.SEOCOMP.configured() || {};
        if (!(i.competitor_urls || []).length && !(comp.list || []).length) return { error: 'No competitor pages are saved for this property. Ask the person which competitor URLs to compare, then call this tool with competitor_urls.' };
        return window.SEOCOMP.run({ page_url: i.page_url, competitor_urls: i.competitor_urls, keyword: i.keyword });
      }
      case 'run_semrush_gap': {
        if (!window.SEOCOMP) return { error: 'The Competitor Analysis menu is not loaded.' };
        const comp = window.SEOCOMP.configured() || {};
        if (!(comp.list || []).length) return { error: 'No competitor pages are saved for this property; run_competitor_analysis with competitor_urls first.' };
        const s = await window.SEOCOMP.run({ semrush: true, limit: i.limit });
        return { semrush: s.semrush, claude_plan: s.claude_plan };
      }
      case 'get_opportunities': {
        const L = window.SEOAGQ ? window.SEOAGQ.list() : [];
        return { tasks: L.filter((t) => !['Applied', 'Rejected'].includes(t.status)).slice(0, Math.min(30, +i.limit || 15)), note: L.length ? '' : 'No tasks yet, or Search Console / GA4 data is still loading. The Opportunities & Actions menu shows the full queue.' };
      }
      case 'create_task': {
        if (!window.SEOAGQ) return { error: 'The approval queue is not loaded.' };
        const pid = X.S.pid; const id = 'assistant:' + String(i.type || 'content') + ':' + String(i.page || i.task).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60);
        const ok = window.SEOAGQ.add(pid, { id, agent: i.type || 'content', type: 'assistant', page: i.page || (c && c.domain ? 'https://' + c.domain + '/' : '/'), task: String(i.task || ''), evidence: 'Dashboard assistant · ' + String(i.evidence || ''), priority: i.priority }, 'Dashboard assistant');
        return ok ? { ok: true, result: 'Added to the approval queue as Proposed. A person approves it in Opportunities & Actions.' } : { error: 'Could not add the task.' };
      }
      case 'build_report': {
        const RP = window.SEOEVREPORT;
        if (RP && typeof RP.fromAgent === 'function') { RP.fromAgent(String(i.request || '').slice(0, 4000)); return { ok: true, result: 'Opened the validated report pipeline with the request; the person checks the settings and clicks Run. The report uses the same queries and checks as chat reports.' }; }
        return { error: 'The report pipeline has not loaded yet; ask the person to type the report request in the chat.' };
      }
      default: return { error: 'Unknown tool' };
    }
  }

  /* ---------- chat rendering ---------- */
  const chatLog = () => { const S = SEO().S; return (S.chatLog[S.pid] = S.chatLog[S.pid] || []); };
  function stepsHtml(steps) {
    return `<div class="agb-steps">${steps.map((s) => {
      if (s.wait) return `<div class="agb-step wait"><div><b>Approval needed:</b> ${esc(s.label)}</div><div class="why">${esc(s.why)}</div><div><button class="ok" data-agb="ok" data-id="${esc(s.id)}">Approve</button><button data-agb="no" data-id="${esc(s.id)}">Decline</button></div></div>`;
      const icon = s.state === 'run' ? '<span class="agb-spin"></span>' : s.state === 'ok' ? '✓' : s.state === 'err' ? '✗' : s.state === 'declined' ? '–' : '·';
      return `<div class="agb-step ${s.state === 'ok' ? 'ok' : s.state === 'err' ? 'err' : ''}"><span class="i">${icon}</span><span>${esc(s.label)}${s.note ? ' <span class="why">— ' + esc(s.note) + '</span>' : ''}</span></div>`;
    }).join('')}</div>`;
  }
  const nearBottom = (el) => !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  function runLine(msg) {
    if (!msg._t0) return '';
    const s = Math.max(0, Math.round((Date.now() - msg._t0) / 1000));
    return `<div class="agb-run"><span class="agb-spin"></span><span class="agb-el">${esc(msg._phase || 'Working')} · ${s} s</span><button data-agb="stop" type="button">Stop</button></div>`;
  }
  // Updates only this message's element; the full dashboard re-render (which made the panel jump) runs only as a fallback.
  function paint(msg, steps, body, meta) {
    msg._inner = `<span class="agb-badge">Assistant agent · Claude</span>${steps.length ? stepsHtml(steps) : ''}${body || ''}${runLine(msg)}${meta ? `<div class="ai-meta">${meta}</div>` : ''}`;
    msg.h = `<div class="agb-body" data-agb-msg="${msg.id}">${msg._inner}</div>`;
    const el = document.querySelector('[data-agb-msg="' + msg.id + '"]');
    const log = document.getElementById('so-log');
    if (el) {
      const stick = nearBottom(log);
      el.innerHTML = msg._inner;
      if (stick && log) log.scrollTop = log.scrollHeight;
      const w = el.querySelector('.agb-step.wait'); if (w && !msg._waitShown) { msg._waitShown = true; try { w.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ } }
      return;
    }
    try { SEO().render(); } catch (e) { /* ignore */ }
    const log2 = document.getElementById('so-log'); if (log2) log2.scrollTop = log2.scrollHeight;
  }
  // elapsed-time line, updated in place once a second
  setInterval(() => {
    if (!RUN || !RUN.msg) return; const msg = RUN.msg;
    const el = document.querySelector('[data-agb-msg="' + msg.id + '"] .agb-el');
    if (el) el.textContent = (msg._phase || 'Working') + ' · ' + Math.round((Date.now() - msg._t0) / 1000) + ' s';
    else if (msg._inner) { const box = document.querySelector('[data-agb-msg="' + msg.id + '"]'); if (!box) { try { SEO().render(); } catch (e) { /* ignore */ } } }
  }, 1000);
  const approve = (id) => new Promise((resolve) => { WAIT[id] = resolve; });
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-agb]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    if (b.dataset.agb === 'stop') { stop(); return; }
    if (b.dataset.agb === 'retry') { const q = b.dataset.q || ''; if (q && !busy) runAgent(q); return; }
    const f = WAIT[b.dataset.id]; if (f) { delete WAIT[b.dataset.id]; f(b.dataset.agb === 'ok'); }
  }, true);

  function stop() {
    if (!RUN) return; RUN.cancelled = true;
    [...RUN.aborts].forEach((f) => { try { f(); } catch (e) { /* ignore */ } });
    Object.keys(WAIT).forEach((k) => { const f = WAIT[k]; delete WAIT[k]; f(false); });
  }
  function busyNote() {
    const ta = document.getElementById('so-chat-in'); if (!ta) return;
    let n = document.getElementById('agb-busy');
    if (!n) { n = document.createElement('div'); n.id = 'agb-busy'; n.className = 'agb-note'; n.setAttribute('role', 'status'); const box = ta.closest('.agu-comp') || ta; box.parentNode.insertBefore(n, box); }
    n.textContent = 'Still working on the previous request — wait for it to finish or press Stop. Your message is kept in the box.';
    clearTimeout(n._t); n._t = setTimeout(() => { if (n.parentNode) n.remove(); }, 6000);
  }
  let seq = 0;
  async function runAgent(text) {
    if (busy) { busyNote(); return false; }
    busy = true;
    const S = SEO().S; const pid = S.pid; const L = chatLog();
    L.push({ r: 'u', h: esc(text) });
    const msg = { r: 'a', h: '', id: 'm' + Date.now().toString(36) + (++seq) }; L.push(msg);
    msg._t0 = Date.now(); msg._phase = 'Planning';
    RUN = { cancelled: false, aborts: new Set(), msg };
    const runTimer = setTimeout(() => { if (RUN && RUN.msg === msg) { RUN.timedOut = true; stop(); } }, RUN_MS);
    const steps = []; let usage = { input: 0, output: 0, cache_read: 0 }; let model = '';
    try { SEO().render(); } catch (e) { /* ignore */ }
    paint(msg, steps, '');
    const M = (CONVO[pid] = CONVO[pid] || []);
    M.push({ role: 'user', content: [{ type: 'text', text }] });
    let final = '', stopped = false;
    try {
      for (let round = 0; round < MAX_STEPS; round++) {
        while (M.length > 22) M.shift();
        while (M.length && (M[0].role !== 'user' || M[0].content.some((x) => x.type === 'tool_result'))) M.shift();
        if (RUN.cancelled) throw new Error('Stopped.');
        msg._phase = round ? 'Thinking · step ' + (round + 1) : 'Planning'; paint(msg, steps, '');
        const j = await api({ mode: 'agent', messages: M, context: context() });
        if (RUN.cancelled) throw new Error('Stopped.');
        model = j.model || model; if (j.usage) { usage.input += j.usage.input || 0; usage.output += j.usage.output || 0; usage.cache_read += j.usage.cache_read || 0; }
        const content = (j.content || []).filter((x) => x && (x.type === 'tool_use' || (x.type === 'text' && String(x.text || '').trim())));
        M.push({ role: 'assistant', content: content.length ? content : [{ type: 'text', text: '(no reply)' }] });
        const texts = content.filter((x) => x.type === 'text').map((x) => x.text).join('\n').trim();
        const uses = content.filter((x) => x.type === 'tool_use');
        if (!uses.length) { final = texts; break; }
        if (texts) final = texts; // interim reasoning, replaced by the final answer
        const results = [];
        for (const u of uses) {
          const step = { label: pretty(u.name, u.input), state: 'run' }; steps.push(step);
          if (NEEDS_OK[u.name]) {
            step.wait = true; step.id = 'agb' + Date.now() + Math.random().toString(36).slice(2, 6); step.why = NEEDS_OK[u.name](u.input || {});
            msg._phase = 'Waiting for your approval'; msg._waitShown = false;
            paint(msg, steps, '');
            const yes = await approve(step.id); step.wait = false;
            if (RUN.cancelled) throw new Error('Stopped.');
            if (!yes) { step.state = 'declined'; step.note = 'declined by you'; results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify({ declined: true, note: 'The person declined this step. Do not retry it; continue without it.' }) }); paint(msg, steps, ''); continue; }
          }
          msg._phase = 'Running: ' + step.label.slice(0, 60);
          paint(msg, steps, '');
          let out;
          try { out = await withTimeout(runTool(u.name, u.input || {}), LONG_TOOLS[u.name] ? LONG_TOOL_MS : TOOL_MS, step.label); } catch (e) { out = { error: e.message }; }
          if (RUN.cancelled) { step.state = 'err'; step.note = 'stopped'; throw new Error('Stopped.'); }
          step.state = out && out.error ? 'err' : 'ok'; if (out && out.error) step.note = String(out.error).slice(0, 140); else if (out && out.result) step.note = String(out.result).slice(0, 140);
          results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out == null ? { ok: true } : out).slice(0, 11000), is_error: !!(out && out.error) });
          paint(msg, steps, '');
        }
        M.push({ role: 'user', content: results });
        if (round === MAX_STEPS - 1) stopped = true;
      }
      if (stopped) final = (final ? final + '\n\n' : '') + '_Stopped after ' + MAX_STEPS + ' steps. Ask me to continue if needed._';
      const meta = esc((model || 'Claude') + ' · ' + steps.length + ' tool step' + (steps.length === 1 ? '' : 's') + ' · ' + usage.input.toLocaleString('en-US') + ' input / ' + usage.output.toLocaleString('en-US') + ' output tokens' + (usage.cache_read ? ' (' + usage.cache_read.toLocaleString('en-US') + ' cached)' : '') + ' · AI-generated; check before sharing');
      msg._t0 = 0;
      paint(msg, steps, md(final || 'Done.'), meta);
    } catch (e) {
      msg._t0 = 0;
      steps.forEach((s) => { if (s.state === 'run') { s.state = 'err'; s.wait = false; s.note = s.note || 'not finished'; } });
      const why = RUN && RUN.timedOut ? 'Stopped after ' + Math.round(RUN_MS / 60000) + ' minutes without a final answer.' : e.message;
      const stopped = /^Stopped/.test(why);
      paint(msg, steps, `<div style="color:${stopped ? 'var(--color-fg-muted,#666)' : 'var(--color-bad)'}">${esc(why)}</div><button class="agb-retry" data-agb="retry" data-q="${esc(text)}" type="button">Try again</button>`);
      // drop the unanswered turn so the next request starts clean: the history must end with a plain assistant reply
      while (M.length && M[M.length - 1].role !== 'assistant') M.pop();
      while (M.length && M[M.length - 1].role === 'assistant' && M[M.length - 1].content.some((x) => x.type === 'tool_use')) { M.pop(); while (M.length && M[M.length - 1].role !== 'assistant') M.pop(); }
    } finally {
      clearTimeout(runTimer); RUN = null;
      busy = false;
      if (SEO().S.pid !== pid) { const L2 = chatLog(); if (!L2.includes(msg)) L2.push({ r: 'u', h: esc(text) }, msg); }
      try { SEO().render(); } catch (e) { /* ignore */ }
    }
  }

  /* ---------- routing: instant rule commands stay local; everything else goes to the agent ---------- */
  const AGENT_WORDS = /\b(run|analy[sz]e|audit|inspect|index(ed|ing)?|check|pagespeed|page speed|speed|competitor|semrush|backlink|keyword gap|content gap|aeo|geo|task|queue|opportunit|report|export|download|why|how|what|which|who|recommend|plan|improve|compare|find|list|tell|give|explain|summar|insight|query|search console|ga4|traffic|drop|increase|decrease)\b/i;
  function wantsAgent(text) {
    if (!status || !status.configured) return false;
    const X = SEO(); let plan = null; try { plan = X.chatParse(text, X.curModel); } catch (e) { plan = null; }
    if (/^\s*(undo|reset( the)? view)\b/i.test(text)) return false;
    const simple = plan && !plan.clarify && plan.actions.length && !AGENT_WORDS.test(text) && !/\?\s*$/.test(text) && text.length < 120;
    return !simple;
  }
  function hook() {
    const X = SEO(); if (!X.chat || X.chat._agent) return;
    const orig = X.chat.click;
    X.chat.click = function (a, t) {
      if (a === 'chat-send' || a === 'chat-sugg') {
        const ta = document.getElementById('so-chat-in');
        const text = a === 'chat-sugg' ? (t && t.dataset.q) || '' : (ta ? ta.value : '');
        if (text.trim() && wantsAgent(text)) { if (busy) { busyNote(); return; } if (a === 'chat-send' && ta) ta.value = ''; runAgent(text.trim()); return; }
      }
      return orig.apply(this, arguments);
    };
    X.chat._agent = true;
  }
  // Enter in the assistant box: window capture runs before ai.js's document-level handler
  window.addEventListener('keydown', (e) => {
    const ta = e.target; if (!ta || ta.id !== 'so-chat-in' || e.key !== 'Enter' || e.shiftKey || !ready()) return;
    const text = ta.value.trim();
    if (text && wantsAgent(text)) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); if (busy) { busyNote(); return; } ta.value = ''; runAgent(text); }
  }, true);
  function labels() {
    const small = document.querySelector('#so-chat .so-chat-h small');
    if (small && status && status.configured && small.dataset.agent !== '1') { small.textContent = 'Agent mode: I can change the dashboard, pull Search Console, GA4, PageSpeed and URL Inspection data, run the Competitor agent, propose tasks (you approve) and build reports. Quick view commands run instantly.'; small.dataset.agent = '1'; small.dataset.ai = '1'; }
    const ta = document.getElementById('so-chat-in');
    if (ta && status && status.configured && !ta.dataset.agent) { ta.placeholder = 'e.g. Why did organic clicks drop? · Compare me with competitor.com · Inspect my top 5 pages'; ta.dataset.agent = '1'; }
  }
  async function tick() {
    const gate = document.getElementById('seoos-gate'); if (gate && !gate.hidden) return;
    if (!status) { try { const r = await fetch('/api/ai', { credentials: 'same-origin' }); status = await r.json(); } catch (e) { status = { configured: false }; } }
    if (ready() && SEO().chat._ai) hook();
    if (ready()) labels();
  }
  setInterval(tick, 1200); setTimeout(tick, 600);
  window.SEOAGENT = { run: (t) => runAgent(t), stop: () => stop(), busy: () => busy, tools: () => Object.keys(NEEDS_OK), convo: () => CONVO };
})();
