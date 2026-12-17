/* SEO OS — reports built from what the user asks in the assistant.
   "Create a report on organic performance for the last 90 days with top queries and AI visibility" →
   applies the dates/property, picks the sections the request mentions (or a full report), loads the data,
   asks Claude for the narrative (KPIs + top rows only) and produces a self-contained HTML report with charts:
   preview, download (.html) and print / save as PDF. Every number comes from GA4, Search Console, Semrush or the
   AI monitoring runs; deterministic code does the maths.
   Saved reports (added 2026-10-27): every finished report is kept in this browser (IndexedDB, last 15 per login), so
   View / Print / Download in the chat still work after a page reload, and the assistant's History lists them
   (window.SEOREPORTS). */
(function () {
  'use strict';
  const SEO = () => window.SEO;
  const ready = () => !!(SEO() && SEO().S && SEO().curModel && SEO().properties && window.dash && SEO().act && SEO().render);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const css = `
.rp-msg .row{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.rp-msg ul{margin:6px 0 0;padding-left:16px}
.rp-msg .bar{height:5px;border-radius:3px;background:var(--so-soft,rgba(0,0,0,.06));overflow:hidden;margin-top:6px}.rp-msg .bar i{display:block;height:100%;background:var(--so-s1,#2f5d9e);transition:width .3s ease}
#rp-modal{position:fixed;inset:0;z-index:1003;display:grid;place-items:center;background:rgba(20,23,29,.45);padding:16px}
#rp-modal .box{width:min(1000px,100%);height:min(92vh,1200px);background:var(--color-panel,#fff);border-radius:16px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.3)}
#rp-modal .top{display:flex;gap:8px;align-items:center;justify-content:space-between;padding:10px 14px;border-bottom:1px solid var(--so-line,var(--color-border-line));flex-wrap:wrap}
#rp-modal .top b{font:400 18px var(--font-anthropic-serif)}
#rp-modal iframe{flex:1;border:0;width:100%;background:#fff}
#rp-modal button{padding:7px 12px;border-radius:9px;border:1px solid var(--so-line,var(--color-border-line));background:var(--color-panel,#fff);color:var(--color-fg,#1d2433);font:600 12.5px var(--font-anthropic-sans);cursor:pointer}
#rp-modal button[data-rp="dl"]{background:var(--color-fg,#1d2433);color:var(--color-bg,#fff);border-color:var(--color-fg,#1d2433)}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const ls = { get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* quota */ } } };
  const REPORTS = {};
  /* ---------- saved reports (IndexedDB, this browser only) ---------- */
  const lid = () => { const l = window.SEOLOGIN && window.SEOLOGIN.get && window.SEOLOGIN.get(); return l ? (l.kind === 'client' ? 'client:' + l.domains[0] : l.kind) : 'anon'; };
  let dbp = null;
  const db = () => (dbp = dbp || new Promise((res, rej) => { try { const q = indexedDB.open('dashos-reports', 1); q.onupgradeneeded = () => q.result.createObjectStore('r', { keyPath: 'id' }); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); } catch (e) { rej(e); } }));
  const tx = (mode, fn) => db().then((d) => new Promise((res, rej) => { const t = d.transaction('r', mode); const st = t.objectStore('r'); const out = fn(st); t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error); }));
  const idbAll = () => tx('readonly', (st) => st.getAll()).then((a) => (a || []).filter((r) => r.login === lid()).sort((x, y) => (x.at < y.at ? 1 : -1))).catch(() => []);
  const idbGet = (id) => tx('readonly', (st) => st.get(id)).then((r) => (r && r.login === lid() ? r : null)).catch(() => null);
  async function idbSave(rec) {
    try {
      await tx('readwrite', (st) => st.put(rec));
      const mine = await idbAll(); const old = mine.slice(15);
      if (old.length) await tx('readwrite', (st) => { old.forEach((r) => st.delete(r.id)); });
    } catch (e) { /* storage blocked or full: the report stays in memory only */ }
  }
  const asReport = (rec) => ({ id: rec.id, html: rec.html, file: rec.file, saved: true });

  /* ---------- numbers ---------- */
  const nf = (d) => new Intl.NumberFormat('en-US', { maximumFractionDigits: d });
  const fN = (v) => (v == null ? '—' : Math.abs(v) >= 100000 ? nf(1).format(v / 1000) + 'K' : nf(0).format(v));
  const fP = (v) => (v == null ? '—' : (v * 100).toFixed(2) + '%');
  const MET = {
    clicks: { src: 'gsc', label: 'Organic clicks', fmt: fN, sum: (r) => r.reduce((s, x) => s + (+x.clicks || 0), 0), day: (x) => +x.clicks || 0 },
    impressions: { src: 'gsc', label: 'Impressions', fmt: fN, sum: (r) => r.reduce((s, x) => s + (+x.impressions || 0), 0), day: (x) => +x.impressions || 0 },
    ctr: { src: 'gsc', label: 'CTR', fmt: fP, rate: 1, sum: (r) => { const i = r.reduce((s, x) => s + (+x.impressions || 0), 0); return i ? r.reduce((s, x) => s + (+x.clicks || 0), 0) / i : null; }, day: (x) => (+x.impressions ? (+x.clicks || 0) / +x.impressions : null) },
    position: { src: 'gsc', label: 'Avg. position', fmt: (v) => (v == null ? '—' : v.toFixed(1)), inv: 1, sum: (r) => { const i = r.reduce((s, x) => s + (+x.impressions || 0), 0); return i ? r.reduce((s, x) => s + (+x.position || 0) * (+x.impressions || 0), 0) / i : null; }, day: (x) => (x.position == null ? null : +x.position) },
    sessions: { src: 'ga4', label: 'Organic sessions', fmt: fN, sum: (r) => r.reduce((s, x) => s + (+x.sessions || 0), 0), day: (x) => +x.sessions || 0 },
    key_events: { src: 'ga4', label: 'Key events', fmt: fN, sum: (r) => r.reduce((s, x) => s + (+x.key_events || 0), 0), day: (x) => +x.key_events || 0 },
    conv_rate: { src: 'ga4', label: 'Conversion rate', fmt: fP, rate: 1, sum: (r) => { const s = r.reduce((a, x) => a + (+x.sessions || 0), 0); return s ? r.reduce((a, x) => a + (+x.key_events || 0), 0) / s : null; }, day: (x) => (+x.sessions ? (+x.key_events || 0) / +x.sessions : null) },
    revenue: { src: 'ga4', label: 'Organic revenue', fmt: (v) => (v == null ? '—' : '$' + nf(0).format(v)), sum: (r) => r.reduce((s, x) => s + (+x.revenue || 0), 0), day: (x) => +x.revenue || 0 },
  };
  const addDay = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const days = (a, b) => { const o = []; if (!a || !b) return o; for (let d = a; d <= b && o.length < 800; d = addDay(d, 1)) o.push(d); return o; };
  const sh = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const lbl = (r) => (r ? new Date(r.start + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) + ' – ' + new Date(r.end + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—');
  function ctx() {
    const S = SEO().S, P = window.dash.params(), p = SEO().curModel.prop; const imp = (p && S.imports[p.pid]) || {};
    return { p, P, gsc: imp.gsc || null, ga4: imp.ga4 || null, cur: { start: P.start, end: P.end }, cmp: P.cmp_start ? { start: P.cmp_start, end: P.cmp_end } : null };
  }
  function metric(c, k) {
    const M = MET[k], src = c[M.src]; if (!src || !src.rows) return null;
    const by = {}; src.rows.forEach((r) => (by[r.date] = r));
    const inR = (r) => src.rows.filter((x) => x.date >= r.start && x.date <= r.end);
    const cur = inR(c.cur), prev = c.cmp ? inR(c.cmp) : [];
    const v = cur.length ? M.sum(cur) : null, pv = prev.length ? M.sum(prev) : null;
    return { k, M, v, pv, d: v != null && pv != null ? v - pv : null, pct: v != null && pv ? (v - pv) / pv : null, sCur: days(c.cur.start, c.cur.end).map((d) => ({ d, v: by[d] ? M.day(by[d]) : null })), sCmp: c.cmp ? days(c.cmp.start, c.cmp.end).map((d) => ({ d, v: by[d] ? M.day(by[d]) : null })) : null };
  }
  const chg = (m) => {
    if (!m || m.d == null) return { t: 'no comparison', cls: '' };
    const good = m.M.inv ? m.d < 0 : m.d > 0, bad = m.M.inv ? m.d > 0 : m.d < 0;
    const t = m.M.rate ? (m.d >= 0 ? '+' : '−') + Math.abs(m.d * 100).toFixed(2) + ' pp' : m.M.inv ? (m.d >= 0 ? '+' : '−') + Math.abs(m.d).toFixed(1) : (m.d >= 0 ? '+' : '−') + fN(Math.abs(m.d)) + (m.pct != null ? ` (${m.d >= 0 ? '+' : '−'}${Math.abs(m.pct * 100).toFixed(1)}%)` : '');
    return { t, cls: good ? 'good' : bad ? 'bad' : '' };
  };
  function agg(rows, dim) {
    const a = {};
    (rows || []).forEach((r) => { const k = r[dim]; if (!k) return; const o = (a[k] = a[k] || { k, clicks: 0, imp: 0, pw: 0 }); o.clicks += +r.clicks || 0; o.imp += +r.impressions || 0; o.pw += (+r.position || 0) * (+r.impressions || 0); });
    return Object.values(a).map((o) => Object.assign(o, { ctr: o.imp ? o.clicks / o.imp : null, pos: o.imp ? o.pw / o.imp : null }));
  }
  const shortUrl = (u) => String(u || '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') || '/';
  async function cmpQueryRows(c) {
    if (!c.cmp || !c.gsc) return null;
    const site = String(c.gsc.name || '').split(' · ').slice(1).join(' · '); if (!site) return null;
    try { const r = await fetch('/api/google/data', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'gscq', id: site, start: c.cmp.start, end: c.cmp.end }) }); const j = await r.json(); return r.ok ? j.rows || [] : null; } catch (e) { return null; }
  }

  const mdHtml = (s) => { let h = '', ul = false; const inl = (x) => esc(x).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>'); String(s || '').split(/\n/).forEach((ln) => { const m = ln.match(/^\s*[-•*]\s+(.*)$/); if (m) { if (!ul) { h += '<ul>'; ul = true; } h += '<li>' + inl(m[1]) + '</li>'; return; } if (ul) { h += '</ul>'; ul = false; } if (ln.trim()) h += '<p>' + inl(ln.trim()) + '</p>'; }); return h + (ul ? '</ul>' : ''); };
  /* ---------- static SVG charts (inline colors so the file works anywhere) ---------- */
  function lineChart(m) {
    const W = 760, H = 230, L = 52, R = 12, T = 12, B = 28;
    const vals = m.sCur.concat(m.sCmp || []).map((x) => x.v).filter((v) => v != null);
    if (!vals.length) return '<p class="muted">No daily data in this period.</p>';
    let lo = m.M.inv ? Math.min(...vals) : Math.min(0, ...vals), hi = Math.max(...vals); if (hi === lo) hi = lo + 1; hi += (hi - lo) * 0.08;
    const n = Math.max(m.sCur.length, m.sCmp ? m.sCmp.length : 0);
    const X = (i) => L + (n <= 1 ? 0 : (i / (n - 1)) * (W - L - R));
    const Y = (v) => (m.M.inv ? T + ((v - lo) / (hi - lo)) * (H - T - B) : H - B - ((v - lo) / (hi - lo)) * (H - T - B));
    const path = (a) => { let d = '', on = false; a.forEach((x, i) => { if (x.v == null) { on = false; return; } d += (on ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(x.v).toFixed(1); on = true; }); return d; };
    const ticks = [0, 1, 2, 3].map((k) => lo + ((hi - lo) * k) / 3);
    const xs = [0, Math.floor((m.sCur.length - 1) / 2), m.sCur.length - 1].filter((v, i, a) => a.indexOf(v) === i);
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(m.M.label)} by day" style="font-family:Arial,sans-serif">
      ${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="#ece6db"/><text x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}" font-size="11" fill="#6b7280" text-anchor="end">${esc(m.M.fmt(v))}</text>`).join('')}
      ${m.sCmp ? `<path d="${path(m.sCmp)}" fill="none" stroke="#b9b4aa" stroke-width="1.6" stroke-dasharray="4 4"/>` : ''}
      <path d="${path(m.sCur)}" fill="none" stroke="#2f5d9e" stroke-width="2.4" stroke-linejoin="round"/>
      ${xs.map((i) => `<text x="${X(i).toFixed(1)}" y="${H - 8}" font-size="11" fill="#6b7280" text-anchor="${i === 0 ? 'start' : i === m.sCur.length - 1 ? 'end' : 'middle'}">${esc(sh(m.sCur[i].d))}</text>`).join('')}
    </svg><div class="legend"><span><i style="border-color:#2f5d9e"></i>${esc(m.M.label)}, ${esc(sh(m.sCur[0].d))} – ${esc(sh(m.sCur[m.sCur.length - 1].d))}</span>${m.sCmp ? `<span><i style="border-color:#b9b4aa;border-top-style:dashed"></i>Comparison, ${esc(sh(m.sCmp[0].d))} – ${esc(sh(m.sCmp[m.sCmp.length - 1].d))}</span>` : ''}</div>`;
  }
  const barRows = (items, fmt, color) => { const max = Math.max(1, ...items.map((x) => x.v || 0)); return `<div class="bars">${items.map((x) => `<div class="b"><span class="l">${esc(x.l)}</span><span class="v">${esc(fmt(x.v))}${x.sub ? ` <small>${esc(x.sub)}</small>` : ''}</span><span class="t"><i style="width:${((x.v || 0) / max) * 100}%;background:${color || '#3f8a6b'}"></i></span></div>`).join('')}</div>`; };
  const table = (rows, cols) => `<table><thead><tr>${cols.map((c) => `<th${c.r ? ' class="r"' : ''}>${esc(c.h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td${c.r ? ' class="r"' : ''}>${c.html ? c.f(r) : esc(c.f(r))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

  /* ---------- what the request asks for ---------- */
  function plan(text) {
    const t = ' ' + text.toLowerCase().replace(/\bai assistants?\b/g, 'aichannel') + ' '; // the GA4 channel name is not a request for AI-visibility monitoring
    const want = {
      gsc: /search console|\bgsc\b|clicks?|impressions?|\bctr\b|positions?|rankings?|organic search|seo/.test(t),
      ga4: /\bga4\b|analytics|sessions?|traffic|visits?|conversions?|key events?|leads?|revenue|sales/.test(t),
      queries: /quer(y|ies)|keywords?|search terms?/.test(t),
      pages: /\bpages?\b|landing|urls?|content/.test(t),
      movers: /movers?|gain(s|ers)?|loss(es)?|declin|drop|grow(th)?|winners?|losers?/.test(t),
      ai: /\bai\b|geo\b|aeo\b|chatgpt|perplexity|gemini|llm|answer engines?|ai visibility|ai mentions?/.test(t),
      channels: /\bchannels?\b|traffic sources?|\bsources? of traffic|\breferr(al|als|ing)\b|\bdirect\b|\bpaid (search|social)\b|\borganic social\b|\bemail\b|\ball traffic\b|source ?\/ ?medium|\baffiliates?\b/.test(t),
      semrush: /semrush|backlinks?|authority|site audit|technical|competitors?/.test(t),
      recs: /recommend|opportunit|actions?|next steps?|plan|priorit|fix|improve/.test(t),
    };
    const focus = window.SEOCH ? window.SEOCH.channelsIn(text) : [];
    const forms = window.SEOCH ? window.SEOCH.wantsForms(text) : false;
    if (focus.length || forms) want.channels = true;
    const specific = Object.values(want).some(Boolean) && !/\b(full|complete|monthly|weekly|quarterly|executive|overall|everything|all)\b/.test(t);
    if (!specific) Object.keys(want).forEach((k) => (want[k] = true));
    if (specific && want.channels && (focus.length || forms ? !/organic (sessions|visits)|\bkpis?\b/.test(t) : !/\bga4\b|analytics|sessions?|conversions?|key events?|revenue|sales/.test(t))) want.ga4 = false; // the channel section covers GA4 here
    if (specific && want.channels && (focus.length || forms) && !/search console|\bgsc\b|clicks?|impressions?|\bctr\b|rankings?|positions?|quer(y|ies)|keywords?/.test(t)) { want.gsc = false; want.pages = false; } // a GA4 channel request
    if (want.queries || want.pages || want.movers) want.gsc = true;
    want.recs = true; // findings always close the report
    const mets = Object.keys(MET).filter((k) => new RegExp({ clicks: 'clicks?', impressions: 'impressions?', ctr: '\\bctr\\b|click.?through', position: 'position|ranking', sessions: 'sessions?|traffic|visits?', key_events: 'key events?|conversions?\\b|leads?', conv_rate: 'conversion rate', revenue: 'revenue|sales' }[k]).test(t));
    const charts = mets.length ? mets : [want.gsc ? 'clicks' : null, want.gsc ? 'impressions' : null, want.ga4 ? 'sessions' : null, want.ga4 ? 'key_events' : null].filter(Boolean);
    const title = (t.match(/report (?:on|about|for) ([^,.?]{3,60}?)(?: for the| for last| last| over| in| with|[,.?]|$)/) || [])[1];
    return { want, charts, title: title ? title.trim().replace(/^the /, '') : null, specific, focus: focus.length ? focus : null, forms };
  }
  const isReport = (text) => /\b(report|reporting|pdf|export|download)\b/i.test(text) && !/^\s*(undo|reset)\b/i.test(text);

  /* ---------- Claude narrative (optional) ---------- */
  async function narrative(text, c, data) {
    let conf = null; try { conf = await fetch('/api/ai', { credentials: 'same-origin' }).then((r) => r.json()); } catch (e) { conf = null; }
    if (!conf || !conf.configured) return null;
    const context = {
      property: c.p ? { name: c.p.name, domain: c.p.domain } : null, period: c.cur, baseline_period: c.cmp,
      how_to_read: 'baseline_period is the comparison period and is earlier than period. value = period, comparison = baseline, change = period minus baseline. Describe changes in that direction (from baseline to period).',
      kpis: data.kpis.filter((m) => m && m.v != null).map((m) => ({ metric: m.M.label, source: m.M.src === 'gsc' ? 'Search Console' : 'GA4', value: m.v, comparison: m.pv, change_abs: m.d, change_pct: m.pct })),
      semrush: data.sem, top_queries: (data.queries || []).slice(0, 25).map((q) => ({ query: q.k, clicks: q.clicks, impressions: q.imp, ctr: q.ctr, position: q.pos })),
      top_pages: (data.pages || []).slice(0, 25).map((q) => ({ page: shortUrl(q.k), clicks: q.clicks, impressions: q.imp })),
      movers: data.movers ? { gains: data.movers.up, losses: data.movers.down } : null,
      ga4_channels: data.ch && data.ch.sum ? window.SEOCH.snap(data.ch) : null, ai_monitoring: data.ai ? data.ai.summary : null,
      rule_findings: data.rules.map((f) => f.title + ': ' + f.evidence),
    };
    try {
      const r = await fetch('/api/ai', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'chat', question: 'Write the narrative for a client report the user asked for: "' + text.slice(0, 400) + '". In "answer" give a 4–6 sentence executive summary focused on what the user asked for (its channels, periods and conversion metric); in "findings" give 3–6 prioritized findings. Changes run from the baseline period to the period. When form_fill_events are given, call the conversion metric form fills; otherwise call it key events and do not call key events form fills. Use only the figures provided. Do not return any actions.', context }) });
      const j = await r.json(); if (!r.ok) return { error: j.error || 'Claude request failed' };
      return j;
    } catch (e) { return { error: e.message }; }
  }

  /* ---------- build ---------- */
  function ruleFindings(c, queries) {
    const out = [];
    if (queries && queries.length) {
      const imps = queries.map((q) => q.imp).sort((a, b) => a - b); const p75 = imps[Math.floor(imps.length * 0.75)] || 0;
      const tot = queries.reduce((s, q) => s + q.clicks, 0) / (queries.reduce((s, q) => s + q.imp, 0) || 1);
      const low = queries.filter((q) => q.imp >= p75 && q.ctr != null && q.ctr < tot).sort((a, b) => b.imp - a.imp).slice(0, 5);
      if (low.length) out.push({ title: 'High impressions, low CTR', evidence: low.map((q) => `“${q.k}” ${fN(q.imp)} impr., CTR ${fP(q.ctr)}, pos ${q.pos ? q.pos.toFixed(1) : '—'}`).join('; '), recommendation: 'Rewrite titles and meta descriptions for these queries’ landing pages to match the search intent; check rich results eligibility.', priority: 'high' });
      const sd = queries.filter((q) => q.pos >= 4 && q.pos <= 20 && q.imp >= p75).sort((a, b) => b.imp - a.imp).slice(0, 5);
      if (sd.length) out.push({ title: 'Striking-distance queries (positions 4–20)', evidence: sd.map((q) => `“${q.k}” pos ${q.pos.toFixed(1)}, ${fN(q.imp)} impr.`).join('; '), recommendation: 'Strengthen these pages with fuller answers, internal links from related pages and refreshed content to move into the top 3.', priority: 'medium' });
    }
    return out;
  }
  function chRules(ch) {
    const out = []; if (!ch.hasCmp) return out;
    const conv = ch.form && !ch.form.error ? 'forms' : 'key_events', cl = conv === 'forms' ? 'form fills' : 'key events';
    const big = ch.sum.channels.filter((x) => x.prev && x.prev.sessions >= 50);
    const pc = (a, b) => (b ? ((a - b) / b) * 100 : null);
    const down = big.filter((x) => pc(x.cur.sessions, x.prev.sessions) <= -15).sort((a, b) => (a.cur.sessions - a.prev.sessions) - (b.cur.sessions - b.prev.sessions)).slice(0, 3);
    if (down.length) out.push({ title: 'Channels losing sessions', evidence: down.map((x) => `${x.channel}: ${fN(x.prev.sessions)} → ${fN(x.cur.sessions)} sessions (${pc(x.cur.sessions, x.prev.sessions).toFixed(1)}%), ${cl} ${fN(x.prev[conv])} → ${fN(x.cur[conv])}`).join('; '), recommendation: 'Check tracking (UTM tags, consent, tag changes) and campaign activity for these channels before drawing conclusions; then review the landing pages they send traffic to.', priority: 'high' });
    const up = big.filter((x) => pc(x.cur.sessions, x.prev.sessions) >= 15).sort((a, b) => (b.cur.sessions - b.prev.sessions) - (a.cur.sessions - a.prev.sessions)).slice(0, 3);
    if (up.length) out.push({ title: 'Channels gaining sessions', evidence: up.map((x) => `${x.channel}: ${fN(x.prev.sessions)} → ${fN(x.cur.sessions)} sessions (+${pc(x.cur.sessions, x.prev.sessions).toFixed(1)}%), ${cl} ${fN(x.prev[conv])} → ${fN(x.cur[conv])}`).join('; '), recommendation: 'Find what drove the gain (campaign, referral source, content) and check that these sessions convert at a similar rate.', priority: 'medium' });
    return out;
  }
  async function build(text, upd) {
    const c = ctx(); const pl = plan(text);
    upd(15, 'Reading GA4 and Search Console…');
    const kpis = ['clicks', 'impressions', 'ctr', 'position', 'sessions', 'key_events', 'conv_rate', 'revenue'].map((k) => metric(c, k));
    const queries = c.gsc && c.gsc.qrows ? agg(c.gsc.qrows, 'query').sort((a, b) => b.clicks - a.clicks || b.imp - a.imp) : null;
    const pages = c.gsc && c.gsc.qrows ? agg(c.gsc.qrows, 'page').sort((a, b) => b.clicks - a.clicks) : null;
    let movers = null;
    if (pl.want.movers && c.cmp && queries) {
      upd(35, 'Loading comparison-period queries…');
      const prev = await cmpQueryRows(c);
      if (prev) {
        const a = {}; queries.forEach((q) => (a[q.k] = { query: q.k, cur: q.clicks, prev: 0 }));
        agg(prev, 'query').forEach((q) => { const x = (a[q.k] = a[q.k] || { query: q.k, cur: 0 }); x.prev = q.clicks; });
        const all = Object.values(a).map((x) => Object.assign(x, { d: x.cur - x.prev }));
        movers = { up: all.filter((x) => x.d > 0).sort((p, q) => q.d - p.d).slice(0, 10), down: all.filter((x) => x.d < 0).sort((p, q) => p.d - q.d).slice(0, 10) };
      }
    }
    // GA4 all traffic by channel
    let ch = null;
    if (pl.want.channels && window.SEOCH) { upd(40, pl.forms ? 'Loading GA4 channels and form-fill events…' : 'Loading GA4 traffic by channel…'); try { ch = await window.SEOCH.ensure({ channels: pl.focus, events: pl.forms }); } catch (e) { ch = { linked: true, error: e.message }; } }
    // Semrush (secondary)
    const m = SEO().curModel; const sem = [];
    ['est_traffic', 'org_keywords', 'top10', 'top3', 'pt_vis', 'pt_pos', 'aio_cited', 'refdomains', 'ascore', 'audit_errors'].forEach((k) => {
      const d = SEO().DEF && SEO().DEF[k]; if (!d) return; let o = null; try { o = SEO().kpi(m, k); } catch (e) { o = null; }
      if (o && o.available && d.type !== 'imp') sem.push({ label: d.label, value: o.fmt(o.g.value), cmp: o.g.cmp != null ? o.fmt(o.g.cmp) : null });
    });
    let semMsg = null; if (!sem.length) { try { const s = window.dash.data('keywords'); semMsg = s && s.status === 'error' ? (/unit/i.test(s.message || '') ? 'Semrush API units balance is zero' : s.message) : 'No Semrush data for this property'; } catch (e) { semMsg = 'Semrush unavailable'; } }
    // AI monitoring
    let ai = null;
    const runs = ls.get('seoos_mon_runs:' + (c.p && c.p.pid), []);
    const ids = [...new Set(runs.map((r) => r.run_id))];
    if (ids.length) {
      const last = runs.filter((r) => r.run_id === ids[ids.length - 1] && !r.error); const by = {};
      last.forEach((r) => { const o = (by[r.platform] = by[r.platform] || { n: 0, m: 0, c: 0 }); o.n++; if (r.brand_mentioned) o.m++; if (r.brand_cited) o.c++; });
      ai = { at: ids[ids.length - 1], rows: last, by, summary: Object.entries(by).map(([k, o]) => ({ engine: k, answers: o.n, mentioned: o.m, cited: o.c })) };
    }
    const rules = ruleFindings(c, queries);
    upd(60, 'Writing the narrative with Claude…');
    if (ch && ch.sum) rules.push(...chRules(ch));
    const nar = await narrative(text, c, { kpis, queries, pages, movers, sem: sem.length ? sem : semMsg, ai, rules, ch });
    upd(90, 'Assembling the report…');
    return { text, c, pl, kpis, queries, pages, movers, sem, semMsg, ai, rules, nar, ch, at: new Date() };
  }

  function chSection(ch, pl, c) {
    const h = `<h2>Channel performance (GA4)</h2>`;
    if (!ch || !ch.linked) return h + '<p class="muted">GA4 is not linked to this property.</p>';
    if (ch.error) return h + '<p class="muted">GA4 channels could not load: ' + esc(ch.error) + '</p>';
    const S = window.SEOCH, list = ch.sum.channels, H = ch.hasCmp;
    if (!list.length) return h + '<p class="muted">GA4 recorded no sessions in this period' + (ch.sum.focus ? ' for ' + esc(ch.sum.focus.join(', ')) : '') + '.</p>';
    const forms = ch.form && !ch.form.error;
    const pc1 = (v) => (v == null ? '—' : (v * 100).toFixed(1) + '%');
    const sec = (v) => (v == null ? '—' : v.toFixed(1) + ' sec');
    const money = (v) => (v == null ? '—' : '$' + nf(0).format(v));
    const int = (v) => (v == null ? '—' : nf(0).format(v));
    const DEF = [['Sessions', 'sessions', 'n'], ['Active users', 'users', 'n'], ['New users', 'new_users', 'n'], ['Engaged sessions', 'engaged', 'n'], ['Engagement rate', 'engagement_rate', 'r'], ['Avg. engagement time / session', 'avg_engagement_sec', 's']]
      .concat(forms ? [['Form fill events', 'forms', 'n'], ['Form fill rate (form fills ÷ sessions)', 'form_rate', 'r']] : [['Key events', 'key_events', 'n'], ['Key event rate (key events ÷ sessions)', 'conv_rate', 'r']])
      .concat(list.some((x) => x.cur.revenue || (x.prev && x.prev.revenue)) ? [['Revenue', 'revenue', 'm']] : []);
    const fv = (k, v) => (k === 'r' ? pc1(v) : k === 's' ? sec(v) : k === 'm' ? money(v) : int(v));
    const chg = (k, a, b) => {
      if (a == null || b == null) return ['—', '—'];
      const d = a - b, sg = d > 0 ? '+' : d < 0 ? '−' : '±', cls = d > 0 ? 'good' : d < 0 ? 'bad' : '';
      if (k === 'r') return [`<b class="${cls}">${sg}${Math.abs(d * 100).toFixed(1)} pts</b>`, '—'];
      const abs = k === 's' ? Math.abs(d).toFixed(1) + ' sec' : k === 'm' ? '$' + nf(0).format(Math.abs(d)) : nf(0).format(Math.abs(d));
      return [`<b class="${cls}">${sg}${abs}</b>`, b ? `<b class="${cls}">${sg}${Math.abs((d / b) * 100).toFixed(1)}%</b>` : (a ? 'new' : '—')];
    };
    const mt = (cur, prev) => `<table><thead><tr><th>Metric</th>${H ? `<th class="r">Baseline · ${esc(lbl(c.cmp))}</th>` : ''}<th class="r">Period · ${esc(lbl(c.cur))}</th>${H ? '<th class="r">Change</th><th class="r">% change</th>' : ''}</tr></thead><tbody>${DEF.map(([l, k, t]) => { const x = H ? chg(t, cur[k], prev ? prev[k] : null) : null; return `<tr><td>${esc(l)}</td>${H ? `<td class="r">${fv(t, prev ? prev[k] : null)}</td>` : ''}<td class="r">${fv(t, cur[k])}</td>${H ? `<td class="r">${x[0]}</td><td class="r">${x[1]}</td>` : ''}</tr>`; }).join('')}</tbody></table>`;
    const out = [h];
    out.push(`<p class="muted small">${ch.sum.focus ? 'Channels in scope: <b>' + esc(ch.sum.focus.join(', ')) + '</b>. Other channels are excluded from the totals.' : 'All channels.'} ${H ? 'Changes run from the baseline (' + esc(lbl(c.cmp)) + ') to the period (' + esc(lbl(c.cur)) + ').' : 'No comparison period is set.'} Source: GA4 Data API, session default channel group.</p>`);
    if (ch.sum.missing && ch.sum.missing.length) out.push(`<p class="muted small">No GA4 sessions in either period for: ${esc(ch.sum.missing.join(', '))}.</p>`);
    if (pl.forms) out.push(forms ? `<p class="small"><b>Conversion metric: form fills</b> = GA4 event count of ${ch.form.events.length ? ch.form.events.map((e) => '<code>' + esc(e) + '</code>').join(', ') : '<i>no events</i>'}${ch.form.confirmed ? ' (chosen in SEO OS).' : ' — <b>auto-detected from event names and not yet confirmed.</b> Confirm them in SEO OS (Overview → All traffic by channel → Choose form-fill events) before sending this report.'}</p>` : `<p class="small"><b>Form fills could not be loaded</b> (${esc((ch.form && ch.form.error) || 'GA4 events unavailable')}). The conversion metric below is GA4 key events, which is not the same as form fills.</p>`);
    else out.push('<p class="muted small">Conversion metric: GA4 key events (all key events, not only form fills). Ask for “form fills” to count chosen form events instead.</p>');
    if (ch.cmpError) out.push('<p class="muted small">Comparison period could not load: ' + esc(ch.cmpError) + '</p>');
    if (!ch.sum.focus || ch.sum.focus.length > 1) out.push(`<h3>${ch.sum.focus ? 'Combined performance (' + ch.sum.focus.length + ' channels)' : 'All channels combined'}</h3>${mt(ch.sum.total, ch.sum.prevTotal)}<p class="muted small">Active and new users are summed across channels, so someone who came through more than one channel is counted more than once. Rates are recalculated from the summed totals.</p>`);
    const shown = ch.sum.focus ? list : list.slice(0, 6);
    out.push(`<h3>Performance by channel${ch.sum.focus ? '' : ' (top ' + shown.length + ' by sessions)'}</h3>` + shown.map((x) => `<h3 style="margin-top:14px">${esc(x.channel)}</h3>${mt(x.cur, x.prev)}`).join(''));
    // mix
    const col = {}; list.forEach((x, i) => (col[x.channel] = i < S.COLORS.length ? S.COLORS[i] : S.OTHER));
    const seg = (k) => list.filter((x) => x[k] > 0).map((x) => `<i style="display:block;height:100%;width:${x[k] * 100}%;background:${col[x.channel]}"></i>`).join('');
    const bar = (lab, k) => `<span class="muted">${lab}</span><div style="display:flex;height:14px;border-radius:4px;overflow:hidden;background:#eee">${seg(k)}</div>`;
    const cs = forms ? 'form_share' : 'conv_share', csl = forms ? 'form fills' : 'key events';
    const pts = (a, b) => (a == null || b == null ? '—' : `${a - b >= 0 ? '+' : '−'}${Math.abs((a - b) * 100).toFixed(1)} pts`);
    out.push(`<h3>Channel mix</h3><p class="muted small">Each channel's slice of the ${ch.sum.focus ? 'in-scope' : 'total'} sessions and ${csl}. A smaller share does not always mean a lower count.</p><div style="display:grid;grid-template-columns:90px 1fr;gap:6px 10px;align-items:center;font-size:12px;margin:8px 0">${H ? bar('Baseline', 'prev_share') : ''}${bar('Period', 'share')}</div><div class="muted small" style="display:flex;flex-wrap:wrap;gap:4px 12px;margin-bottom:6px">${list.slice(0, 10).map((x) => `<span><span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${col[x.channel]};margin-right:4px"></span>${esc(x.channel)}</span>`).join('')}</div>
      <table><thead><tr><th>Channel</th>${H ? '<th class="r">% of sessions · baseline</th>' : ''}<th class="r">% of sessions · period</th>${H ? '<th class="r">Change</th><th class="r">% of ' + csl + ' · baseline</th>' : ''}<th class="r">% of ${csl} · period</th>${H ? '<th class="r">Change</th>' : ''}</tr></thead><tbody>${list.map((x) => `<tr><td>${esc(x.channel)}</td>${H ? `<td class="r">${pc1(x.prev_share)}</td>` : ''}<td class="r">${pc1(x.share)}</td>${H ? `<td class="r">${pts(x.share, x.prev_share)}</td><td class="r">${pc1(x['prev_' + cs])}</td>` : ''}<td class="r">${pc1(x[cs])}</td>${H ? `<td class="r">${pts(x[cs], x['prev_' + cs])}</td>` : ''}</tr>`).join('')}</tbody></table>`);
    return out.join('');
  }
  const periodName = (r) => {
    if (!r) return '';
    const a = new Date(r.start + 'T00:00:00Z'), b = new Date(r.end + 'T00:00:00Z'), last = new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth() + 1, 0)).getUTCDate();
    if (a.getUTCDate() === 1 && b.getUTCDate() === last && a.getUTCFullYear() === b.getUTCFullYear()) {
      const m0 = a.getUTCMonth(), m1 = b.getUTCMonth();
      if (m0 % 3 === 0 && m1 === m0 + 2) return 'Q' + (m0 / 3 + 1) + ' ' + a.getUTCFullYear();
      if (m0 === m1) return a.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    }
    return lbl(r);
  };
  function html(R) {
    const { c, pl, kpis } = R; const p = c.p || { name: 'Property', domain: '' };
    const pn = c.cmp ? periodName(c.cur) + ' vs ' + periodName(c.cmp) : periodName(c.cur);
    const title = pl.title ? pl.title.charAt(0).toUpperCase() + pl.title.slice(1) + ' report' : (pl.focus || pl.forms ? (pl.focus && pl.focus.length <= 3 ? pl.focus.join(', ') : 'Channel') + ' performance: ' + pn : 'SEO & search performance report');
    const kp = (src) => kpis.filter((m) => m && m.M.src === src);
    const kpiTable = (ms) => table(ms, [{ h: 'Metric', f: (m) => m.M.label }].concat(c.cmp ? [{ h: 'Baseline · ' + lbl(c.cmp), r: 1, f: (m) => m.M.fmt(m.pv) }] : []).concat([{ h: 'Period · ' + lbl(c.cur), r: 1, f: (m) => m.M.fmt(m.v) }, { h: 'Change', r: 1, html: 1, f: (m) => { const x = chg(m); return `<b class="${x.cls}">${esc(x.t)}</b>`; } }]));
    const sec = [];
    // summary
    const nar = R.nar && !R.nar.error ? R.nar : null;
    const autoSum = kpis.filter((m) => m && m.v != null && ['clicks', 'impressions', 'sessions', 'key_events'].includes(m.k)).map((m) => `${m.M.label}: ${m.M.fmt(m.v)}${m.d != null ? ` (${chg(m).t} vs comparison)` : ''}`).join(' · ');
    sec.push(`<h2>Executive summary</h2>${nar ? mdHtml(nar.answer) + '<p class="muted small">Narrative written by Claude (AI) from the figures in this report — verify before sharing.</p>' : `<p>${esc(autoSum || 'No GA4 or Search Console data was loaded for this property and period.')}</p>${R.nar && R.nar.error ? `<p class="muted small">AI narrative unavailable: ${esc(R.nar.error)}</p>` : ''}`}`);
    // KPIs
    if (pl.want.gsc && c.gsc) sec.push(`<h2>Google Search (Search Console)</h2>${kpiTable(kp('gsc'))}${R.pl.charts.filter((k) => MET[k].src === 'gsc').map((k) => { const m = kpis.find((x) => x && x.k === k); return m ? `<h3>${esc(m.M.label)} by day</h3>${lineChart(m)}` : ''; }).join('')}`);
    else if (pl.want.gsc) sec.push('<h2>Google Search (Search Console)</h2><p class="muted">Search Console is not linked to this property.</p>');
    if (pl.want.ga4 && c.ga4) sec.push(`<h2>Organic visits (GA4)</h2><p class="muted small">Session default channel group = Organic Search.</p>${kpiTable(kp('ga4'))}${R.pl.charts.filter((k) => MET[k].src === 'ga4').map((k) => { const m = kpis.find((x) => x && x.k === k); return m ? `<h3>${esc(m.M.label)} by day</h3>${lineChart(m)}` : ''; }).join('')}`);
    else if (pl.want.ga4) sec.push('<h2>Organic visits (GA4)</h2><p class="muted">GA4 is not linked to this property.</p>');
    if (pl.want.channels) sec.push(chSection(R.ch, pl, c));
    if (pl.want.queries && R.queries) sec.push(`<h2>Top search queries</h2>${barRows(R.queries.slice(0, 10).map((q) => ({ l: q.k, v: q.clicks, sub: fN(q.imp) + ' impr. · pos ' + (q.pos ? q.pos.toFixed(1) : '—') })), fN)}${table(R.queries.slice(0, 25), [{ h: 'Query', f: (q) => q.k }, { h: 'Clicks', r: 1, f: (q) => fN(q.clicks) }, { h: 'Impressions', r: 1, f: (q) => fN(q.imp) }, { h: 'CTR', r: 1, f: (q) => fP(q.ctr) }, { h: 'Position', r: 1, f: (q) => (q.pos ? q.pos.toFixed(1) : '—') }])}`);
    if (pl.want.pages && R.pages) sec.push(`<h2>Top landing pages from search</h2>${barRows(R.pages.slice(0, 10).map((q) => ({ l: shortUrl(q.k), v: q.clicks, sub: fN(q.imp) + ' impr.' })), fN, '#2f5d9e')}${table(R.pages.slice(0, 25), [{ h: 'Page', f: (q) => shortUrl(q.k) }, { h: 'Clicks', r: 1, f: (q) => fN(q.clicks) }, { h: 'Impressions', r: 1, f: (q) => fN(q.imp) }, { h: 'CTR', r: 1, f: (q) => fP(q.ctr) }])}`);
    if (pl.want.movers && R.movers) { const cols = [{ h: 'Query', f: (r) => r.query }, { h: 'Clicks', r: 1, f: (r) => fN(r.cur) }, { h: 'Before', r: 1, f: (r) => fN(r.prev) }, { h: 'Change', r: 1, html: 1, f: (r) => `<b class="${r.d > 0 ? 'good' : 'bad'}">${r.d > 0 ? '+' : '−'}${fN(Math.abs(r.d))}</b>` }]; sec.push(`<h2>Biggest query gains and losses</h2><div class="two"><div><h3>Gains</h3>${R.movers.up.length ? table(R.movers.up, cols) : '<p class="muted">None</p>'}</div><div><h3>Losses</h3>${R.movers.down.length ? table(R.movers.down, cols) : '<p class="muted">None</p>'}</div></div>`); }
    if (pl.want.ai) sec.push(`<h2>AI answer visibility</h2>${R.ai ? `<p class="muted small">Latest monitoring run ${esc(new Date(R.ai.at).toLocaleString())} · prompts sent to AI assistants via their APIs with web search.</p>${barRows(Object.entries(R.ai.by).map(([k, o]) => ({ l: k, v: o.m / o.n, sub: o.m + '/' + o.n + ' answers mention the brand · ' + o.c + ' cite the site' })), (v) => Math.round(v * 100) + '%', '#8a5aa8')}${table(R.ai.rows.slice(0, 20), [{ h: 'Engine', f: (r) => r.platform }, { h: 'Prompt', f: (r) => r.prompt }, { h: 'Mentioned', f: (r) => (r.brand_mentioned ? 'Yes' : 'No') }, { h: 'Cited', f: (r) => (r.brand_cited ? 'Yes' : 'No') }, { h: 'Competitors', f: (r) => String(r.competitors_mentioned || '').split('|').filter(Boolean).join(', ') || '—' }])}` : '<p class="muted">No AI answer monitoring runs for this property yet (GEO → AI answer monitoring).</p>'}`);
    if (pl.want.semrush) sec.push(`<h2>Semrush (secondary source)</h2>${R.sem.length ? table(R.sem, [{ h: 'Metric', f: (s) => s.label }, { h: 'Value', r: 1, f: (s) => s.value }, { h: 'Comparison', r: 1, f: (s) => s.cmp || '—' }]) + '<p class="muted small">Semrush figures are third-party estimates or observed SERPs.</p>' : `<p class="muted">${esc(R.semMsg || 'Not available')}.</p>`}`);
    const finds = (nar && nar.findings && nar.findings.length ? nar.findings.map((f) => ({ title: f.title || f.observation, evidence: f.evidence, interpretation: f.interpretation, recommendation: f.recommendation, priority: f.priority, verified: f.verified })) : []).concat(nar && nar.findings && nar.findings.length ? [] : R.rules);
    if (pl.want.recs) sec.push(`<h2>Findings and recommendations</h2>${finds.length ? finds.map((f) => `<div class="find"><div class="tags"><span class="tag ${esc(f.priority || '')}">${esc(f.priority || 'medium')} priority</span>${f.verified === false ? '<span class="tag">hypothesis</span>' : ''}</div><h3>${esc(f.title)}</h3><p><b>Evidence:</b> ${esc(f.evidence || '')}</p>${f.interpretation ? `<p><b>Interpretation:</b> ${esc(f.interpretation)}</p>` : ''}<p><b>Recommendation:</b> ${esc(f.recommendation || '')}</p></div>`).join('') : '<p class="muted">No findings could be derived from the loaded data.</p>'}${nar && nar.findings && nar.findings.length ? '<p class="muted small">Findings written by Claude (AI) from this report’s figures.</p>' : '<p class="muted small">Findings calculated by rules from Search Console and GA4 data.</p>'}`);
    const logo = p.logo === 'site-a' && window.SEO_LOGO ? `<img src="${window.SEO_LOGO}" alt="" style="height:36px;width:36px;border-radius:8px">` : `<span class="lg">${esc((p.name || '?').slice(0, 1))}</span>`;
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} — ${esc(p.name)}</title>
<style>
body{margin:0;background:#f7f4ee;color:#1d2433;font:14px/1.55 -apple-system,"Segoe UI",Roboto,Arial,sans-serif}
.wrap{max-width:960px;margin:0 auto;padding:32px 28px 60px}
header{display:flex;gap:14px;align-items:center;border-bottom:1px solid #e3ddd2;padding-bottom:16px;margin-bottom:8px}
.lg{display:inline-grid;place-items:center;width:36px;height:36px;border-radius:8px;background:#1d2433;color:#fff;font-weight:700}
h1{font:400 30px Georgia,"Times New Roman",serif;margin:0}h2{font:400 22px Georgia,serif;margin:30px 0 10px;padding-top:6px;border-top:1px solid #e3ddd2}h3{font-size:14px;margin:16px 0 6px}
.meta{color:#5d6576;font-size:12.5px}.muted{color:#5d6576}.small{font-size:12px}
.req{background:#fffdf9;border:1px solid #e3ddd2;border-radius:12px;padding:10px 14px;margin:14px 0;font-size:13px}
table{width:100%;border-collapse:collapse;margin:8px 0 4px;font-size:13px;background:#fffdf9}th,td{text-align:left;padding:7px 9px;border-bottom:1px solid #ece6db;vertical-align:top}th{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#5d6576}.r{text-align:right;font-variant-numeric:tabular-nums}
.good{color:#1f7a4d}.bad{color:#b3261e}
.legend{display:flex;gap:16px;font-size:12px;color:#5d6576;margin:2px 0 8px}.legend i{display:inline-block;width:16px;border-top:2.4px solid;vertical-align:middle;margin-right:6px}
.bars{display:flex;flex-direction:column;gap:8px;margin:8px 0 12px}.b{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 10px;font-size:13px}.b .l{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.b .v{text-align:right}.b small{color:#5d6576}.b .t{grid-column:1/-1;height:7px;border-radius:4px;background:#ece6db;overflow:hidden}.b .t i{display:block;height:100%;border-radius:4px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:18px}@media(max-width:700px){.two{grid-template-columns:1fr}}
.find{background:#fffdf9;border:1px solid #e3ddd2;border-radius:12px;padding:12px 14px;margin:10px 0}.find h3{margin:4px 0}.find p{margin:4px 0}
.tags{display:flex;gap:6px}.tag{font-size:11px;padding:1px 8px;border-radius:999px;border:1px solid #c9c1b3}.tag.high{color:#b3261e;border-color:#b3261e}.tag.medium{color:#a3620a;border-color:#a3620a}.tag.low{color:#1f7a4d;border-color:#1f7a4d}
footer{margin-top:36px;border-top:1px solid #e3ddd2;padding-top:12px;font-size:12px;color:#5d6576}
@media print{body{background:#fff}.wrap{padding:0}h2{break-after:avoid}table,.find,svg{break-inside:avoid}}
</style></head><body><div class="wrap">
<header>${logo}<div><h1>${esc(title)}</h1><div class="meta">${esc(p.name)} · ${esc(p.domain)} · period ${esc(lbl(c.cur))}${c.cmp ? ' · baseline ' + esc(lbl(c.cmp)) : ''} · generated ${esc(R.at.toLocaleString())}</div></div></header>
<div class="req"><b>Requested:</b> “${esc(R.text)}”${R.scope && R.scope.length ? `<div class="muted small" style="margin-top:4px">${R.scope.map(esc).join(' · ')}</div>` : ''}</div>
${sec.join('\n')}
<footer><b>Sources & method.</b> Primary: Google Search Console (web search clicks, impressions, CTR, impression-weighted position; query lists exclude anonymized queries) and GA4 (Organic Search sessions, key events, revenue) via their APIs with the signed-in Google account. Secondary: Semrush estimates where available. AI visibility: prompt runs through AI assistant APIs with web search. Changes run from the baseline (comparison) period to the period shown above; rates change in percentage points; positions: lower is better. Generated by SEO OS.</footer>
</div></body></html>`;
  }

  /* ---------- chat flow ---------- */
  const ALLOWED = new Set(['select_property', 'set_date_range', 'set_comparison', 'set_goal']);
  function applyScope(text) {
    const done = [];
    const ap = window.SEOCH ? window.SEOCH.applyPeriods(text) : { applied: false, notes: [] };
    ap.notes.forEach((n) => done.push(n));
    let pl = null; try { pl = SEO().chatParse(text, SEO().curModel); } catch (e) { pl = null; }
    if (pl && !pl.clarify) (pl.actions || []).filter((a) => ALLOWED.has(a.name) && !(ap.applied && (a.name === 'set_date_range' || a.name === 'set_comparison'))).forEach((a) => { try { const r = SEO().act[a.name].apply(null, a.args) || {}; done.push((r.ok === false ? '✗ ' : '✓ ') + a.label); } catch (e) { /* ignore */ } });
    if (!ap.applied && window.SEOCH) { const sw = window.SEOCH.ensureChronological(); if (sw) done.push(sw); }
    return done;
  }
  function fresh() {
    const c = ctx();
    const gOk = !c.gsc || (c.gsc.qrange && c.gsc.qrange[0] === c.cur.start && c.gsc.qrange[1] === c.cur.end);
    const aOk = !c.ga4 || !c.ga4.rows.length || c.ga4.rows.some((r) => r.date >= c.cur.start);
    return gOk && aOk;
  }
  const msgHtml = (id, R, prog, note, scope) => {
    if (!R) return `<div class="rp-msg"><b>Building your report…</b><div class="muted">${esc(note || '')}</div><div class="bar"><i style="width:${prog || 5}%"></i></div>${scope && scope.length ? `<div class="muted" style="margin-top:4px">${esc(scope.join(' · '))}</div>` : ''}</div>`;
    const inc = [R.pl.want.gsc && 'Search Console', R.pl.want.ga4 && 'GA4', R.pl.want.channels && ((R.pl.focus ? R.pl.focus.join(' + ') : 'all channels') + (R.pl.forms ? ' (form fills)' : '')), R.pl.want.queries && 'top queries', R.pl.want.pages && 'top pages', R.pl.want.movers && 'gains & losses', R.pl.want.ai && 'AI visibility', R.pl.want.semrush && 'Semrush', 'findings'].filter(Boolean);
    return `<div class="rp-msg"><b>Report ready</b> · ${esc(R.c.p ? R.c.p.name : '')} · ${esc(lbl(R.c.cur))}<ul><li>Includes: ${esc(inc.join(', '))}</li><li>${R.nar && !R.nar.error ? 'Narrative and findings by Claude (AI) from the report figures' : R.nar && R.nar.error ? 'AI narrative unavailable (' + esc(R.nar.error) + '); rule-based findings used' : 'Rule-based summary and findings (Claude not configured)'}</li>${scope && scope.length ? `<li>${esc(scope.join(' · '))}</li>` : ''}</ul>${R.ch && R.ch.form && !R.ch.form.error && !R.ch.form.confirmed ? `<div class="muted" style="margin-top:6px">Form fills used: ${esc(R.ch.form.events.join(', ') || 'none found')} — auto-detected. <button class="ch-link" data-chev="open">Choose form-fill events</button>, then ask again.</div>` : ''}<div class="row"><button class="btn primary" data-rp="view" data-id="${id}">Preview</button><button class="btn" data-rp="dl" data-id="${id}">Download HTML</button><button class="btn" data-rp="print" data-id="${id}">Print / PDF</button></div></div>`;
  };
  async function run(text) {
    const S = SEO().S; const L = (S.chatLog[S.pid] = S.chatLog[S.pid] || []);
    L.push({ r: 'u', h: esc(text) });
    const id = 'r' + Date.now(); const msg = { r: 'a', h: msgHtml(id, null, 5, 'Applying your request…') }; L.push(msg); SEO().render();
    const scope = applyScope(text);
    if (S.pid && S.chatLog[S.pid] !== L) { (S.chatLog[S.pid] = S.chatLog[S.pid] || []).push({ r: 'u', h: esc(text) }, msg); }
    const upd = (p, note) => { msg.h = msgHtml(id, null, p, note, scope); SEO().render(); };
    upd(10, 'Waiting for GA4 and Search Console data for these periods…');
    const t0 = Date.now(); while (!fresh() && Date.now() - t0 < 25000) await new Promise((r) => setTimeout(r, 600));
    try {
      const R = await build(text, upd);
      R.scope = scope; R.html = html(R); REPORTS[id] = R;
      idbSave({ id, login: lid(), html: R.html, file: fileName(R), text, prop: R.c.p && R.c.p.name, domain: R.c.p && R.c.p.domain, period: R.c.cur, at: R.at.toISOString() });
      const hist = ls.get('seoos_reports', []); hist.unshift({ id, text, prop: R.c.p && R.c.p.name, at: R.at.toISOString() }); ls.set('seoos_reports', hist.slice(0, 20));
      msg.h = msgHtml(id, R, 100, '', scope);
    } catch (e) { msg.h = `<div class="rp-msg"><b>Report failed.</b> ${esc(e.message)}</div>`; }
    SEO().render();
    setTimeout(() => { const lg = document.getElementById('so-log'); if (lg) lg.scrollTop = lg.scrollHeight; }, 60);
  }
  function fileName(R) { if (R.file) return R.file; return 'seo-report-' + (R.c.p ? R.c.p.domain : 'site') + '-' + R.c.cur.start + '-to-' + R.c.cur.end + '.html'; }
  function preview(R, print) {
    let m = document.getElementById('rp-modal'); if (m) m.remove();
    m = document.createElement('div'); m.id = 'rp-modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
    m.innerHTML = `<div class="box"><div class="top"><b>Report preview</b><div style="display:flex;gap:6px"><button class="btn" data-rp="dl" data-id="${R.id}">Download HTML</button><button class="btn" data-rp="printnow">Print / PDF</button><button class="btn" data-rp="close">Close</button></div></div><iframe title="Report preview"></iframe></div>`;
    document.body.appendChild(m);
    const fr = m.querySelector('iframe'); fr.srcdoc = R.html;
    m.addEventListener('click', (e) => { if (e.target === m) m.remove(); });
    if (print) fr.addEventListener('load', () => setTimeout(() => { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (e) { /* ignore */ } }, 300), { once: true });
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-rp]'); if (!b) return;
    const a = b.dataset.rp; const R = REPORTS[b.dataset.id];
    if (a === 'close') { const m = document.getElementById('rp-modal'); if (m) m.remove(); return; }
    if (a === 'printnow') { const fr = document.querySelector('#rp-modal iframe'); try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (x) { /* ignore */ } return; }
    const go = (R) => {
      R.id = b.dataset.id;
      if (a === 'view') preview(R);
      if (a === 'print') preview(R, true);
      if (a === 'dl') { const u = URL.createObjectURL(new Blob([R.html], { type: 'text/html' })); const l = document.createElement('a'); l.href = u; l.download = fileName(R); document.body.appendChild(l); l.click(); setTimeout(() => { URL.revokeObjectURL(u); l.remove(); }, 500); }
    };
    if (R) return go(R);
    // after a page reload: load the saved copy from this browser
    idbGet(b.dataset.id).then((rec) => { if (!rec) { SEO().toast('This report is no longer saved in this browser — ask for it again.'); return; } REPORTS[rec.id] = asReport(rec); go(REPORTS[rec.id]); });
  });
  window.SEOREPORTS = {
    list: () => idbAll().then((a) => a.map((r) => ({ id: r.id, text: r.text, prop: r.prop, domain: r.domain, period: r.period, at: r.at, file: r.file }))),
    open: (id, how) => idbGet(id).then((rec) => { if (!rec) return false; const R = REPORTS[id] || asReport(rec); REPORTS[id] = R; R.id = id; if (how === 'dl') { const u = URL.createObjectURL(new Blob([R.html], { type: 'text/html' })); const l = document.createElement('a'); l.href = u; l.download = fileName(R); document.body.appendChild(l); l.click(); setTimeout(() => { URL.revokeObjectURL(u); l.remove(); }, 500); } else preview(R); return true; }),
    remove: (id) => tx('readwrite', (st) => st.delete(id)).catch(() => null),
  };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { const m = document.getElementById('rp-modal'); if (m) m.remove(); } });

  // take report requests before the other assistant handlers (registered first: this file loads before viz.js)
  window.addEventListener('keydown', (e) => {
    const ta = e.target; if (!ta || ta.id !== 'so-chat-in' || e.key !== 'Enter' || e.shiftKey || !ready()) return;
    const text = ta.value.trim(); if (!text || !isReport(text)) return;
    e.preventDefault(); e.stopImmediatePropagation(); ta.value = ''; run(text);
  }, true);
  window.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-act="chat-send"], [data-act="chat-sugg"]'); if (!b || !ready()) return;
    const ta = document.getElementById('so-chat-in');
    const text = (b.dataset.act === 'chat-sugg' ? b.dataset.q || '' : (ta ? ta.value : '')).trim(); if (!text || !isReport(text)) return;
    e.preventDefault(); e.stopImmediatePropagation(); if (b.dataset.act === 'chat-send' && ta) ta.value = ''; run(text);
  }, true);

  // the "HTML report" button builds the same live report (opens the assistant to show progress)
  window.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-act="export-top"]'); if (!b || !ready()) return;
    e.preventDefault(); e.stopImmediatePropagation();
    SEO().S.chat = 'open'; SEO().render();
    run('Create a full SEO report for the selected period');
  }, true);

  // suggestions: show report examples in the assistant
  function sugg() {
    const box = document.getElementById('so-sugg'); if (!box || box.querySelector('[data-rpq]')) return;
    ['Create a full SEO report for the last 90 days', 'Report on Organic Search, Organic Social and AI Assistant form fills, last quarter vs the quarter before', 'Report on top queries and pages with recommendations'].forEach((q) => { const b = document.createElement('button'); b.dataset.act = 'chat-sugg'; b.dataset.q = q; b.dataset.rpq = '1'; b.textContent = q; box.appendChild(b); });
  }
  let t = 0; new MutationObserver(() => { clearTimeout(t); t = setTimeout(sugg, 60); }).observe(document.documentElement, { childList: true, subtree: true });
})();
