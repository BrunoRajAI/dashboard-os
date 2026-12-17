/* SEO OS — Claude reads every view (added 2026-10-26). Loads after tenant.js.
   No rule-based readings are shown any more:
   - every menu gets a "Claude reading" card under its heading: what happened, why, what to do next, written by Claude
     from that view's KPIs and top rows (POST /api/ai mode "summary"; generated once the view's data has settled, cached
     per property, menu, period and data; Regenerate on demand);
   - the rule-generated executive summaries, the rule-based Overview takeaway, the rule-based Competitor
     recommendations and the rule-based action list are hidden; Overview opportunities come from Claude's findings;
   - every assistant message goes to the Claude agent (the instant rule-based command parser is switched off);
   - Semrush requests carry the property in view (X-SEOOS-Property) so the server uses that property's Semrush key. */
(function () {
  'use strict';
  const TOP = 25;
  const SKIP_SECTIONS = new Set(['actions', 'competitors', 'settings', 'reports', 'blogsocial', 'apitrack', 'logins', 'aimodels']); // own Claude agents / no data reading
  const css = `
.so-takeaway{display:none !important}
.so-card:has(.so-sum),#ov-ai,#cp-recs{display:none !important}
.llm-take{margin:6px 0 0;font-size:14px;line-height:1.55;max-width:900px}
.llm-take b{font-weight:600}
#llm-read{margin:0 0 16px}
#llm-read .llm-h{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap}
#llm-read h3{margin:0;font-size:15px}
#llm-read .llm-sum{font-size:14px;line-height:1.6;margin:8px 0 10px}
#llm-read .llm-sum p{margin:0 0 6px}
#llm-read .llm-fs{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px}
#llm-read .llm-f{border:1px solid var(--so-line,var(--color-border-line));border-radius:12px;padding:11px 12px;background:var(--so-bg,var(--color-bg));font-size:12.5px;line-height:1.5;display:flex;flex-direction:column;gap:3px}
#llm-read .llm-f h4{margin:0 0 2px;font-size:13.5px}
#llm-read .k{font-weight:600;color:var(--color-fg-muted);font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;margin-top:4px}
#llm-read .tags{display:flex;gap:6px;flex-wrap:wrap}
#llm-read .tag{font-size:10.5px;padding:1px 7px;border-radius:999px;border:1px solid var(--so-line,var(--color-border-line))}
#llm-read .tag.high{color:var(--color-bad);border-color:currentColor}#llm-read .tag.medium{color:var(--color-warn);border-color:currentColor}#llm-read .tag.low{color:var(--color-ok);border-color:currentColor}
#llm-read .meta{font-size:11px;color:var(--color-fg-muted);margin-top:8px}
#llm-read .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
#llm-read .bad{color:var(--color-bad)}
#llm-read .skel{height:12px;border-radius:6px;background:var(--so-line,var(--color-border-line));opacity:.55;margin:7px 0;animation:llmp 1.2s ease-in-out infinite}
@keyframes llmp{50%{opacity:.25}}
@media (prefers-reduced-motion:reduce){#llm-read .skel{animation:none}}`;
  const st = document.createElement('style'); st.id = 'llm-css'; st.textContent = css; document.head.appendChild(st);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const md = (t) => {
    let html = '', inList = false; const inl = (x) => esc(x).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    String(t || '').split(/\r?\n/).forEach((ln) => {
      const b = ln.match(/^\s*[-•*]\s+(.*)$/);
      if (b) { if (!inList) { html += '<ul>'; inList = true; } html += '<li>' + inl(b[1]) + '</li>'; return; }
      if (inList) { html += '</ul>'; inList = false; }
      if (ln.trim()) html += '<p>' + inl(ln.trim()) + '</p>';
    });
    return html + (inList ? '</ul>' : '');
  };
  const SEO = () => window.SEO;
  const ready = () => !!(SEO() && SEO().S && SEO().curModel && window.dash && SEO().kpi);
  const gateOpen = () => { const g = document.getElementById('seoos-gate'); return !!(g && !g.hidden); };
  const hash = (t) => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };

  /* ---------- Semrush: tell the server which property is in view ---------- */
  const curDomain = () => { try { const m = SEO().curModel; return (m && m.prop && m.prop.domain) || window.dash.params().domain || ''; } catch (e) { return ''; } };
  if (!window.fetch._llm) {
    const of = window.fetch;
    const f = function (url, opts) {
      try {
        const u = typeof url === 'string' ? url : url && url.url;
        if (u && /^\/api\/semrush\b/.test(u)) { const d = curDomain(); if (d) { opts = Object.assign({}, opts || {}); const h = new Headers((opts && opts.headers) || {}); h.set('X-SEOOS-Property', d); opts.headers = h; } }
      } catch (e) { /* ignore */ }
      return of.call(this, url, opts);
    };
    f._llm = true; window.fetch = f;
  }

  /* ---------- assistant: every message goes to Claude ---------- */
  function patchChat() {
    const X = SEO(); if (!X || !X.chatParse || X.chatParse._llm) return;
    const f = function () { return { actions: [], find: null }; }; f._llm = true; X.chatParse = f;
  }

  /* ---------- snapshot of the current view ---------- */
  const SKIP_SRC = new Set(['property_settings', 'projects', 'campaigns']);
  const BAD = /e-?mail|phone|token|key$|api_?key|password|secret|ga4_property|gsc_property/i;
  const scal = (v) => (v == null || typeof v === 'number' || typeof v === 'boolean' ? v : typeof v === 'string' ? v.slice(0, 160) : undefined);
  const rowsOf = (rows) => (rows || []).slice(0, TOP).map((r) => { const o = {}; Object.keys(r || {}).slice(0, 18).forEach((k) => { if (BAD.test(k)) return; const v = scal(r[k]); if (v !== undefined && v !== '') o[k] = v; }); return o; });
  function snapshot() {
    const X = SEO(), S = X.S, m = X.curModel, P = window.dash.params();
    const kpis = []; let loading = false;
    Object.keys(X.DEF || {}).forEach((k) => {
      let o; try { o = X.kpi(m, k); } catch (e) { return; }
      if (!o || !o.available) return; const d = o.delta || {};
      kpis.push({ key: k, label: o.d.label, type: o.d.type, better: o.d.better, value: o.g.value, compare: o.g.cmp == null ? null : o.g.cmp, change_pct: d.ok && d.pct != null ? d.pct : null, change_abs: d.ok ? d.abs : null, period: o.g.curLabel || null, compare_period: o.g.cmpLabel || null, note: o.g.extraNote || o.g.reason || null });
    });
    const sources = {};
    [...(m.need || [])].forEach((id) => {
      if (SKIP_SRC.has(id)) return; const s = m.get(id); if (!s) return;
      if (['loading', 'stale'].includes(s.status)) loading = true;
      sources[id] = { status: s.status, rows_total: (s.rows || []).length, top_rows: s.status === 'ok' ? rowsOf(s.rows) : [] };
    });
    const imp = (S.imports && m.prop && S.imports[m.prop.pid]) || {};
    const fp = {};
    if (imp.gsc) fp.search_console = { source: imp.gsc.live ? 'Search Console API (live)' : 'imported file', days: (imp.gsc.rows || []).length, top_queries: rowsOf((imp.gsc.qrows || []).slice().sort((a, b) => (b.impressions || 0) - (a.impressions || 0))) };
    if (imp.ga4) fp.ga4 = { source: imp.ga4.live ? 'GA4 Data API (live), Organic Search' : 'imported file', days: (imp.ga4.rows || []).length };
    const sec = X.SECTIONS && X.SECTIONS[S.section];
    return {
      loading,
      ctx: {
        property: m.prop ? { name: m.prop.name, domain: m.prop.domain } : null,
        section: S.section, section_label: sec ? sec.label : S.section, section_purpose: sec ? sec.desc : '', goal: S.goal,
        period: { start: P.start, end: P.end, compare_start: P.cmp_start || null, compare_end: P.cmp_end || null },
        filters: (X.filterLabels && X.filterLabels()) || [], kpis, sources, first_party: fp,
        instructions: 'Read this menu (' + (sec ? sec.label : S.section) + ') for the property: what happened, why it may have happened, and what to do next. Focus on what this menu shows.',
      },
    };
  }

  /* ---------- readings (one per property + menu + period + data) ---------- */
  const full = (r) => !!(r && (String(r.answer || '').trim() || (Array.isArray(r.findings) && r.findings.length))); // an empty reading is an error, never a card
  const R = {}; // key → { status, answer, findings, data_gaps, model, at, error }
  let pending = null, stable = { sig: null, since: 0 };
  const store = { get: (k) => { try { return JSON.parse(sessionStorage.getItem('llm:' + k) || 'null'); } catch (e) { return null; } }, set: (k, v) => { try { sessionStorage.setItem('llm:' + k, JSON.stringify(v)); } catch (e) { /* ignore */ } } };
  function viewKey(snap) { const c = snap.ctx; return [c.property && c.property.domain, c.section, c.period.start, c.period.end, c.period.compare_start, c.period.compare_end, c.goal, hash(JSON.stringify([c.kpis, c.sources, c.first_party, c.filters]))].join('|'); }
  async function generate(key, ctx, force) {
    R[key] = { status: 'loading' }; pending = key; paint();
    try {
      const r = await fetch('/api/ai', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'summary', context: force ? Object.assign({}, ctx, { regenerated_at: new Date().toISOString() }) : ctx }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      if (!full(j)) throw new Error('Claude returned an empty reading. Please try again.');
      R[key] = { status: 'ok', answer: j.answer || '', findings: j.findings || [], data_gaps: j.data_gaps || [], model: j.model, at: j.at };
      store.set(key, R[key]);
    } catch (e) { R[key] = { status: 'error', error: e.message }; }
    if (pending === key) pending = null;
    paint();
  }
  let curKey = null, curSnap = null;
  function step() {
    if (!ready() || gateOpen()) return;
    patchChat();
    const sec = SEO().S.section;
    if (SKIP_SECTIONS.has(sec)) { curKey = null; paint(); return; }
    let snap; try { snap = snapshot(); } catch (e) { return; }
    curSnap = snap;
    const key = viewKey(snap);
    if (key !== stable.sig) { stable = { sig: key, since: Date.now() }; }
    curKey = key;
    if (!R[key]) { const saved = store.get(key); if (saved && full(saved)) R[key] = saved; }
    const settled = !snap.loading && Date.now() - stable.since > 2500;
    const hasData = snap.ctx.kpis.length || Object.values(snap.ctx.sources).some((s) => s.rows_total) || Object.keys(snap.ctx.first_party).length;
    if (!R[key] && settled && hasData && !pending) generate(key, snap.ctx);
    paint();
  }

  /* ---------- rendering ---------- */
  const P = (f) => `<div class="llm-f"><div class="tags"><span class="tag ${esc(f.priority)}">${esc(f.priority || '')} priority</span><span class="tag">${f.verified ? 'Verified in data' : 'Hypothesis'}</span>${f.confidence ? `<span class="tag">${esc(f.confidence)} confidence</span>` : ''}</div><h4>${esc(f.title || '')}</h4>
    <div class="k">What happened</div><div>${esc(f.observation || '')}</div><div class="k">Evidence</div><div>${esc(f.evidence || '')}</div>
    ${f.interpretation ? `<div class="k">Why</div><div>${esc(f.interpretation)}</div>` : ''}${f.impact ? `<div class="k">Impact</div><div>${esc(f.impact)}</div>` : ''}
    <div class="k">What to do next</div><div>${esc(f.recommendation || '')}</div></div>`;
  function cardHtml() {
    const r = curKey && R[curKey];
    const label = curSnap ? curSnap.ctx.section_label : '';
    let body;
    if (!r) body = curSnap && curSnap.loading ? '<p class="meta">Waiting for this view’s data to finish loading…</p><div class="skel" style="width:70%"></div><div class="skel" style="width:55%"></div>' : '<p class="meta">Claude will read this view as soon as its data settles.</p><div class="skel" style="width:65%"></div>';
    else if (r.status === 'loading') body = '<p class="meta">Claude is reading this view…</p><div class="skel" style="width:80%"></div><div class="skel" style="width:60%"></div><div class="skel" style="width:70%"></div>';
    else if (r.status === 'error') body = `<p class="bad">${esc(r.error)}</p><div class="row"><button class="btn" data-llm="regen">Try again</button></div>`;
    else body = `${String(r.answer || '').trim() ? `<div class="llm-sum">${md(r.answer)}</div>` : ''}${r.findings.length ? `<div class="llm-fs">${r.findings.map(P).join('')}</div>` : ''}
      ${r.data_gaps && r.data_gaps.length ? `<p class="meta">Data gaps: ${esc(r.data_gaps.join(' · '))}</p>` : ''}
      <div class="row meta"><button class="btn" data-llm="regen">Regenerate</button><span>${esc(r.model || 'Claude')} · ${esc(r.at ? new Date(r.at).toLocaleString() : '')} · AI-generated from this view’s figures — verify before sharing.</span></div>`;
    return `<div class="so-card span2" id="llm-read"><div class="llm-h"><div><h3>Claude reading${label ? ' · ' + esc(label) : ''}</h3><p class="note">What happened, why it may have happened and what to do next</p></div><span class="ai-badge">Claude · AI-generated</span></div>${body}</div>`;
  }
  function paint() {
    const work = document.getElementById('so-work');
    let el = document.getElementById('llm-read');
    if (!work || !curKey) { if (el) el.remove(); takeaway(null); return; }
    const head = work.querySelector('.so-sec-head');
    if (!head) return;
    const html = cardHtml(); const sig = hash(html);
    if (el && el.dataset.sig === sig && el.previousElementSibling === head) { takeaway(R[curKey]); return; }
    const tmp = document.createElement('div'); tmp.innerHTML = html; const n = tmp.firstElementChild; n.dataset.sig = sig;
    if (el) el.remove();
    head.after(n);
    takeaway(R[curKey]);
  }
  function takeaway(r) {
    const old = document.querySelector('.so-takeaway'); let t = document.querySelector('.llm-take');
    if (!old) { if (t) t.remove(); return; }
    const first = r && r.status === 'ok' ? (String(r.answer).split(/(?<=[.!?])\s+/)[0] || '') : '';
    const html = first ? '<b>Claude:</b> ' + esc(first) : '';
    if (!html) { if (t) t.remove(); return; }
    if (!t) { t = document.createElement('p'); t.className = 'llm-take'; old.after(t); }
    if (t.dataset.h !== html) { t.innerHTML = html; t.dataset.h = html; }
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-llm="regen"]'); if (!b || !curKey || !curSnap) return;
    e.preventDefault(); delete R[curKey]; try { sessionStorage.removeItem('llm:' + curKey); } catch (x) { /* ignore */ }
    generate(curKey, curSnap.ctx, true);
  });

  /* ---------- Overview opportunities: Claude's findings instead of the rule list ---------- */
  function patchActions() {
    const X = SEO(); if (!X || !X.actions || X.actions._llm) return;
    const f = function () {
      const r = curKey && R[curKey];
      if (!r || r.status !== 'ok') return [];
      return (r.findings || []).filter((x) => x && x.recommendation).map((x, i) => ({ id: 'llm:' + i + ':' + hash(x.recommendation), cat: 'llm', action: x.recommendation, evidence: x.evidence || '', affected: '', reasoning: x.interpretation || '', priority: x.priority ? x.priority.charAt(0).toUpperCase() + x.priority.slice(1) : 'Medium', confidence: x.confidence ? x.confidence.charAt(0).toUpperCase() + x.confidence.slice(1) : 'Medium', owner: 'SEO / Content', success: x.impact || '', score: { high: 3, medium: 2, low: 1 }[x.priority] || 1, src: 'claude' }));
    };
    f._llm = true; X.actions = f;
  }

  // No flicker (2026-10-27): when the dashboard redraws the menu, the Claude reading card is put back in the same frame
  // instead of 60 ms later (paint() only writes when the card is missing or changed, so it settles after one pass).
  const inWork = (m) => { const n = m.target; return !!(n && n.closest && n.closest('#so-work') && !n.closest('#llm-read,.llm-take')); };
  new MutationObserver((ms) => { if (ready() && ms.some(inWork)) { try { paint(); } catch (e) { /* next tick */ } } clearTimeout(step._t); step._t = setTimeout(() => { if (ready()) { patchChat(); patchActions(); paint(); } }, 60); }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(() => { patchActions(); step(); }, 1000);
  window.SEOLLM = { readings: R, current: () => (curKey ? R[curKey] : null) };
})();
