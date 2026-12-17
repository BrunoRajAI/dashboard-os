/* SEO OS — Claude API layer.
   1) Assistant: open questions go to Claude (rule-based commands stay instant). Claude may return dashboard actions,
      which are validated and applied through the same SEO.act functions the UI uses.
   2) "AI executive summary (Claude)" card on Overview with prioritized Observation → Evidence → Recommendation findings.
   Only KPIs, comparisons and the top 25 rows of the current view are sent — no emails, Google account data or keys. */
(function () {
  'use strict';
  const TOP = 25;
  const css = `
.ai-badge{display:inline-flex;align-items:center;gap:4px;font-size:10.5px;font-weight:600;letter-spacing:.02em;padding:2px 7px;border-radius:999px;background:color-mix(in srgb,var(--so-s4,#8a5aa8) 14%,transparent);color:var(--so-s4,#8a5aa8)}
.ai-ans p{margin:0 0 6px}.ai-ans ul{margin:2px 0 6px;padding-left:16px}
.ai-meta{margin-top:6px;font-size:10.5px;color:var(--color-fg-muted)}
.ai-dots span{display:inline-block;width:5px;height:5px;margin-right:3px;border-radius:50%;background:currentColor;opacity:.3;animation:aidot 1s infinite}
.ai-dots span:nth-child(2){animation-delay:.15s}.ai-dots span:nth-child(3){animation-delay:.3s}
@keyframes aidot{50%{opacity:1}}
@media (prefers-reduced-motion:reduce){.ai-dots span{animation:none;opacity:.7}}
.so[data-motion="off"] .ai-dots span{animation:none;opacity:.7}
.ai-fs{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px}
.ai-f{border:1px solid var(--so-line,var(--color-border-line));border-radius:12px;padding:12px;background:var(--so-bg,var(--color-bg));font-size:12.5px;line-height:1.5;display:flex;flex-direction:column;gap:4px;animation:aiin .25s var(--cds-ease-out,ease-out) both}
.so[data-motion="off"] .ai-f{animation:none}
@keyframes aiin{from{opacity:0;transform:translateY(4px)}}
.ai-f h4{margin:0 0 2px;font-size:13.5px}
.ai-f .k{font-weight:600;color:var(--color-fg-muted);font-size:11px;text-transform:uppercase;letter-spacing:.04em;margin-top:4px}
.ai-f .tags{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:2px}
.ai-f .tag{font-size:10.5px;padding:1px 7px;border-radius:999px;border:1px solid var(--so-line,var(--color-border-line))}
.ai-f .tag.high{color:var(--color-bad);border-color:currentColor}.ai-f .tag.medium{color:var(--color-warn);border-color:currentColor}.ai-f .tag.low{color:var(--color-ok);border-color:currentColor}
.ai-msg-f{margin-top:6px;padding-top:6px;border-top:1px dashed var(--so-line,var(--color-border-line))}
.ai-msg-f div{margin:3px 0}
#ov-ai .ai-sum{font-size:14px;line-height:1.6}
#ov-ai .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
#ov-ai .warn{color:var(--color-warn)}#ov-ai .bad{color:var(--color-bad)}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const md = (t) => {
    const lines = String(t || '').split(/\r?\n/);
    let html = '', inList = false;
    const inl = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    lines.forEach((ln) => {
      const b = ln.match(/^\s*[-•*]\s+(.*)$/);
      if (b) { if (!inList) { html += '<ul>'; inList = true; } html += '<li>' + inl(b[1]) + '</li>'; return; }
      if (inList) { html += '</ul>'; inList = false; }
      if (ln.trim()) html += '<p>' + inl(ln.trim()) + '</p>';
    });
    if (inList) html += '</ul>';
    return '<div class="ai-ans">' + html + '</div>';
  };
  const SEO = () => window.SEO;
  const ready = () => !!(SEO() && SEO().S && SEO().act && SEO().chat && SEO().curModel && window.dash);
  const AI = { status: null, sums: {}, hist: {} };
  let chState = null; // GA4 channel state loaded for the current question (focus channels, form fills)

  async function api(body) {
    const r = await fetch('/api/ai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) });
    let j = null; try { j = await r.json(); } catch (e) { /* ignore */ }
    if (!r.ok) { const e = new Error((j && j.error) || 'Request failed (' + r.status + ')'); e.code = j && j.code; throw e; }
    return j;
  }
  async function loadStatus() { try { const r = await fetch('/api/ai', { credentials: 'same-origin' }); AI.status = await r.json(); } catch (e) { AI.status = { configured: false }; } }

  /* ---------- snapshot of the current view (metrics + top rows only) ---------- */
  const SKIP_SRC = new Set(['property_settings', 'projects', 'campaigns']);
  const BAD_FIELD = /e-?mail|phone|token|key|password|secret|ga4_property|gsc_property/i;
  const scal = (v) => (v == null || typeof v === 'number' || typeof v === 'boolean' ? v : typeof v === 'string' ? v.slice(0, 160) : undefined);
  const rowsOf = (rows) => (rows || []).slice(0, TOP).map((r) => { const o = {}; Object.keys(r || {}).slice(0, 18).forEach((k) => { if (BAD_FIELD.test(k)) return; const v = scal(r[k]); if (v !== undefined && v !== '') o[k] = v; }); return o; });
  function snapshot() {
    const X = SEO(), S = X.S, m = X.curModel, P = window.dash.params();
    const kpis = [];
    Object.keys(X.DEF || {}).forEach((k) => {
      let o; try { o = X.kpi(m, k); } catch (e) { return; }
      if (!o || !o.available) return;
      const d = o.delta || {};
      kpis.push({ key: k, label: o.d.label, type: o.d.type, better: o.d.better, value: o.g.value, compare: o.g.cmp == null ? null : o.g.cmp, change_abs: d.ok ? d.abs : null, change_pct: d.ok && d.pct != null ? d.pct : null, period: o.g.curLabel || null, compare_period: o.g.cmpLabel || null, note: o.g.extraNote || o.g.reason || null });
    });
    const sources = {};
    [...(m.need || [])].forEach((id) => {
      if (SKIP_SRC.has(id)) return;
      const s = m.get(id); if (!s) return;
      sources[id] = { status: s.status, rows_total: (s.rows || []).length, truncated: !!s.cut, top_rows: s.status === 'ok' ? rowsOf(s.rows) : [] };
    });
    const imp = (S.imports[m.prop && m.prop.pid] || {});
    const fp = {};
    if (imp.gsc) fp.search_console = { source: imp.gsc.live ? 'Search Console API (live)' : 'imported file', top_queries: rowsOf((imp.gsc.qrows || []).slice().sort((a, b) => (b.impressions || 0) - (a.impressions || 0))) };
    if (imp.ga4) fp.ga4 = { source: imp.ga4.live ? 'GA4 Data API (live), Organic Search only (KPIs above)' : 'imported file' };
    if (window.SEOCH) { try { fp.ga4_channels = window.SEOCH.snap(chState || undefined); } catch (e) { /* ignore */ } }
    const props = (X.properties(S.custom, S.overrides) || []).slice(0, 30).map((p) => ({ id: p.pid, name: p.name, domain: p.domain }));
    return {
      today: (X.D && X.D.today && X.D.today()) || null,
      property: m.prop ? { id: m.prop.pid, name: m.prop.name, domain: m.prop.domain, competitors: [P.comp1, P.comp2].filter(Boolean) } : null,
      section: S.section, goal: S.goal, filters: (X.filterLabels && X.filterLabels()) || [],
      period: { start: P.start, end: P.end, compare_start: P.cmp_start || null, compare_end: P.cmp_end || null, compare_mode: S.cmpMode },
      kpis, sources, first_party: fp,
      properties: props,
      actions_help: {
        select_property: 'args: [property_id] from properties[].id',
        set_date_range: 'args: [{preset: "7d"|"28d"|"90d"|"mtd"|"prevmonth"}] or [{start:"YYYY-MM-DD", end:"YYYY-MM-DD"}] (max 366 days, not in the future)',
        set_comparison: 'args: [{mode:"prev"|"yoy"|"none"}] or [{mode:"custom", start, end}]',
        set_filters: 'args: [{brand?: "branded"|"nonbranded", intent?: string, posMin?: number, posMax?: number, question?: boolean, aio?: boolean|null, topic?: string, page?: string, text?: string}]',
        clear_filter: 'args: ["brand"|"intent"|"pos"|"question"|"aio"|"topic"|"page"|"text"]',
        set_goal: 'args: [' + Object.keys(X.GOALS || {}).map((g) => '"' + g + '"').join('|') + ']',
        show_section: 'args: [' + Object.keys(X.SECTIONS || {}).map((g) => '"' + g + '"').join('|') + ']',
        sort_table: 'args: [table_id, column_key, "asc"|"desc"]',
        set_competitors: 'args: ["domain1.com", "domain2.com"]',
        explain_metric: 'args: [kpi key from kpis[].key]',
        undo: 'args: []',
      },
    };
  }

  /* ---------- assistant ---------- */
  const QUESTION = /^(why|what|how|which|who|when|where|should|could|would|is|are|do|does|can you (analy|explain|tell|summar|recommend|suggest|compare|find|identify)|explain why|analy[sz]e|recommend|suggest|summari[sz]e|give me|tell me|write|draft|plan|prioriti[sz]e|diagnose|investigate)\b/i;
  function wantsClaude(text) {
    if (!AI.status || !AI.status.configured) return false;
    const X = SEO();
    let plan = null; try { plan = X.chatParse(text, X.curModel); } catch (e) { plan = null; }
    if (plan && plan.clarify) return false;
    const hasActs = plan && (plan.actions.length || plan.find);
    if (/^\s*(undo|reset( the)? view)\b/i.test(text)) return false;
    if (window.SEOCH && window.SEOCH.isChannelQuery(text) && !/\b(report|reporting|pdf|export|download)\b/i.test(text)) return true; // channel questions need GA4 channel data + Claude
    return !hasActs || QUESTION.test(text.trim()) || /\?\s*$/.test(text);
  }
  const log = () => { const S = SEO().S; return (S.chatLog[S.pid] = S.chatLog[S.pid] || []); };
  const hist = () => { const pid = SEO().S.pid; return (AI.hist[pid] = AI.hist[pid] || []); };
  function runActions(actions) {
    const A = SEO().act;
    return actions.map((a) => {
      const label = a.name + '(' + a.args.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ') + ')';
      if (typeof A[a.name] !== 'function') return { ok: false, label, msg: 'Not allowed.' };
      try { const r = A[a.name].apply(null, a.args) || {}; return { ok: r.ok !== false, label, msg: r.msg || '' }; } catch (e) { return { ok: false, label, msg: 'Rejected: ' + e.message }; }
    });
  }
  const findingHtml = (f) => `<div><b>${esc(f.title || f.observation)}</b> <span class="muted">· ${esc(f.priority || '')} priority · ${f.verified ? 'verified in data' : 'hypothesis'}</span><br>${esc(f.evidence || '')}${f.recommendation ? '<br>→ ' + esc(f.recommendation) : ''}</div>`;
  async function askClaude(text) {
    const S = SEO().S;
    const L = log(), H = hist();
    L.push({ r: 'u', h: esc(text) });
    const msg = { r: 'a', h: `<span class="ai-badge">Claude</span> <span class="ai-dots" aria-label="Claude is thinking"><span></span><span></span><span></span></span>` };
    L.push(msg); SEO().render();
    const pid0 = S.pid;
    try {
      const CH = window.SEOCH; chState = null; let scopeNotes = []; let periodsSet = false;
      if (CH) { // apply the periods / property named in the question first, so the data matches it
        const ap = CH.applyPeriods(text); scopeNotes = ap.notes; periodsSet = ap.applied;
        if (CH.isChannelQuery(text) || !ap.applied) {
          let pl = null; try { pl = SEO().chatParse(text, SEO().curModel); } catch (e) { pl = null; }
          if (pl && !pl.clarify) (pl.actions || []).filter((a) => (a.name === 'select_property' || (!ap.applied && (a.name === 'set_date_range' || a.name === 'set_comparison'))) && CH.isChannelQuery(text)).forEach((a) => { try { SEO().act[a.name].apply(null, a.args); } catch (e) { /* ignore */ } });
        }
        if (!ap.applied) { const sw = CH.ensureChronological(); if (sw) scopeNotes.push(sw); }
        SEO().render();
        const fc = CH.channelsIn(text);
        try { chState = await Promise.race([CH.ensure({ events: CH.wantsForms(text), channels: fc.length ? fc : null }), new Promise((r) => setTimeout(() => r(null), 12000))]); } catch (e) { chState = null; }
        if (ap.applied) await new Promise((r) => setTimeout(r, 1500)); // let GA4 / Search Console reload for the new dates
      }
      const ctx = snapshot();
      if (scopeNotes.length) ctx.scope_applied = scopeNotes;
      const j = await api({ mode: 'chat', question: text, history: H.slice(-6), context: ctx });
      H.push({ r: 'u', t: text }, { r: 'a', t: j.answer });
      // the periods written in the question win over date changes suggested by Claude
      const acts = (j.actions || []).filter((a) => !(periodsSet && (a.name === 'set_date_range' || a.name === 'set_comparison')));
      const res = acts.length ? runActions(acts) : [];
      msg.h = `<span class="ai-badge">Claude · AI-generated</span>${scopeNotes.length ? `<div class="muted" style="margin:2px 0 4px">${esc(scopeNotes.join(' · '))}</div>` : ''}${md(j.answer)}` +
        (res.length ? `<div class="acts"><b>Applied to the dashboard:</b>${res.map((r) => `<span>${r.ok ? '✓' : '✗'} <code>${esc(r.label)}</code> — ${esc(r.msg)}</span>`).join('')}</div>` : '') +
        (j.findings && j.findings.length ? `<div class="ai-msg-f">${j.findings.map(findingHtml).join('')}</div>` : '') +
        (j.data_gaps && j.data_gaps.length ? `<div class="muted" style="margin-top:4px">Data gaps: ${esc(j.data_gaps.join(' · '))}</div>` : '') +
        `<div class="ai-meta">${esc(j.model || 'Claude')} · from KPIs and top ${TOP} rows of this view · verify before sharing</div>`;
      if (S.pid !== pid0) { const L2 = log(); L2.push({ r: 'u', h: esc(text) }, msg); }
    } catch (e) {
      msg.h = `<span class="ai-badge">Claude</span><div class="bad" style="color:var(--color-bad)">${esc(e.message)}</div>`;
    }
    SEO().render();
  }
  function hookChat() {
    const X = SEO();
    if (!X.chat || X.chat._ai) return;
    const orig = X.chat.click;
    X.chat.click = function (a, t) {
      if (a === 'chat-send' || a === 'chat-sugg') {
        const ta = document.getElementById('so-chat-in');
        const text = a === 'chat-sugg' ? (t && t.dataset.q) || '' : (ta ? ta.value : '');
        if (text.trim() && wantsClaude(text)) { if (a === 'chat-send' && ta) ta.value = ''; askClaude(text.trim()); return; }
      }
      return orig.apply(this, arguments);
    };
    X.chat._ai = true;
  }
  // Enter key in the assistant box (captured before the built-in handler)
  document.addEventListener('keydown', (e) => {
    const ta = e.target;
    if (!ta || ta.id !== 'so-chat-in' || e.key !== 'Enter' || e.shiftKey || !ready()) return;
    const text = ta.value.trim();
    if (text && wantsClaude(text)) { e.preventDefault(); e.stopPropagation(); ta.value = ''; askClaude(text); }
  }, true);

  /* ---------- AI executive summary card (Overview) ---------- */
  const sumKey = () => { const P = window.dash.params(); return [SEO().S.pid, P.start, P.end, P.cmp_start, P.cmp_end, SEO().S.goal].join('|'); };
  function cardHtml() {
    const s = AI.sums[sumKey()];
    const conf = AI.status && AI.status.configured;
    let body;
    if (!conf) body = `<div class="so-empty"><b>Claude is not connected.</b>Add <code>ANTHROPIC_API_KEY</code> in Vercel → Settings → Environment Variables and redeploy to enable AI summaries and open questions in the assistant.</div>`;
    else if (!s) body = `<div class="row"><button class="btn primary" data-ai="gen">Generate with Claude</button><span class="cap muted">Sends this view’s KPIs, comparisons and top ${TOP} rows (no personal data) to the Claude API.</span></div>`;
    else if (s.loading) body = `<div class="row"><span class="ai-dots"><span></span><span></span><span></span></span><span class="cap muted">Claude is reading the current view…</span></div>`;
    else if (s.error) body = `<div class="bad">${esc(s.error)}</div><div class="row"><button class="btn" data-ai="gen">Try again</button></div>`;
    else body = `<div class="ai-sum">${md(s.answer)}</div>
      ${s.findings.length ? `<div class="ai-fs">${s.findings.map((f) => `<div class="ai-f"><div class="tags"><span class="tag ${esc(f.priority)}">${esc(f.priority)} priority</span><span class="tag">${f.verified ? 'Verified in data' : 'Hypothesis'}</span><span class="tag">${esc(f.confidence)} confidence</span></div><h4>${esc(f.title || '')}</h4>
        <div class="k">Observation</div><div>${esc(f.observation)}</div><div class="k">Evidence</div><div>${esc(f.evidence)}</div>
        ${f.interpretation ? `<div class="k">Interpretation</div><div>${esc(f.interpretation)}</div>` : ''}${f.impact ? `<div class="k">Impact</div><div>${esc(f.impact)}</div>` : ''}
        <div class="k">Recommendation</div><div>${esc(f.recommendation)}</div></div>`).join('')}</div>` : ''}
      ${s.data_gaps && s.data_gaps.length ? `<p class="cap muted">Data gaps: ${esc(s.data_gaps.join(' · '))}</p>` : ''}
      <div class="row"><button class="btn" data-ai="gen">Regenerate</button><span class="cap muted">${esc(s.model)} · ${esc(new Date(s.at).toLocaleString())} · AI-generated from the figures on this dashboard — verify before sharing.</span></div>`;
    return `<div class="so-card span2" id="ov-ai" data-card="ov-ai"><div class="so-card-h"><div><h3>AI executive summary</h3><p class="note">What happened, why it may have happened and what to do next — written by Claude from this view</p></div></div><div class="so-badges"><span class="ai-badge">Claude API · AI-generated</span></div>${body}</div>`;
  }
  function placeCard() {
    if (!ready() || SEO().S.section !== 'overview') return;
    const anchor = document.getElementById('ov-summary');
    if (!anchor) return;
    const html = cardHtml();
    let el = document.getElementById('ov-ai');
    if (el && el.dataset.sig === html.length + '|' + sumKey()) return;
    const tmp = document.createElement('div'); tmp.innerHTML = html; const n = tmp.firstElementChild; n.dataset.sig = html.length + '|' + sumKey();
    if (el) el.replaceWith(n); else anchor.parentNode.insertBefore(n, anchor);
  }
  async function genSummary() {
    const k = sumKey();
    AI.sums[k] = { loading: true }; placeCard();
    try { const j = await api({ mode: 'summary', context: snapshot() }); AI.sums[k] = { answer: j.answer, findings: j.findings || [], data_gaps: j.data_gaps || [], model: j.model, at: j.at }; }
    catch (e) { AI.sums[k] = { error: e.message }; }
    placeCard();
  }
  document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('[data-ai="gen"]'); if (b) { e.preventDefault(); genSummary(); } });

  /* ---------- labels elsewhere on the page ---------- */
  function fixLabels() {
    if (!AI.status || !AI.status.configured) return;
    const small = document.querySelector('#so-chat .so-chat-h small');
    if (small && !small.dataset.ai) { small.textContent = 'Dashboard commands run instantly in the page; open questions are answered by Claude (Claude API) from this view’s KPIs and top rows.'; small.dataset.ai = '1'; }
    document.querySelectorAll('#so-app td').forEach((td) => {
      if (td.dataset.ai) return;
      if (td.textContent.trim() === 'Rule-based' && td.previousElementSibling && /AI in this page/.test(td.previousElementSibling.textContent)) {
        td.innerHTML = '<span class="good" style="color:var(--color-ok)">Connected</span> Rule-based commands + Claude API (' + esc(AI.status.model || '') + ')'; td.dataset.ai = '1';
        const nx = td.nextElementSibling; if (nx) nx.textContent = 'Claude answers open questions in the assistant, can apply validated dashboard actions, and writes the AI executive summary on Overview. It receives KPIs, comparisons and the top ' + TOP + ' rows of the current view only; the API key stays on the server.';
      }
    });
  }
  let t = 0;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => { placeCard(); fixLabels(); }, 40); }).observe(document.documentElement, { childList: true, subtree: true });
  async function tick() {
    const gate = document.getElementById('seoos-gate');
    if (gate && !gate.hidden) return;
    if (!AI.status || AI.status.error) await loadStatus();
    if (ready()) { hookChat(); placeCard(); fixLabels(); }
  }
  setInterval(tick, 1500); setTimeout(tick, 400);
})();
