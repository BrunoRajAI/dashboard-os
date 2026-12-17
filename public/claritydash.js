/* Dashboard OS — Clarity (added 2026-10-29). One sidebar menu "Clarity" with two tabs: "Dashboard" (charts and data
   heatmaps, this file) and "Data tables" (metric tables + daily history, rendered by clarity.js into #cl-root). Tokens and
   the Partner sites coverage table live in Connections & settings (clarity.js). "API usage" opens the API tracker
   filtered to Clarity calls. Data from the Clarity Data Export API via /api/clarity (shared tokens, cache and quota).
   One dashboard = up to 3 Clarity requests (overview; Device × Channel × Browser; URL), each cached 6 h on the server.
   Clarity's API returns aggregates only - no click coordinates or scroll maps - so the click / scroll heatmaps
   themselves stay in Clarity; every page row links there. The heatmaps here are data heatmaps (colour = value).
   Colour: one sequential blue for magnitude (heatmaps), categorical slots 1-3 for trend lines; values are always
   printed or in the tooltip, never colour alone. Insights are rule-based; thresholds are listed on the page. */
(function () {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
  const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
  const login = () => (window.SEOLOGIN && window.SEOLOGIN.get ? window.SEOLOGIN.get() : null);
  const css = `
#cd-root{--s1:#2a78d6;--s2:#eb6834;--s3:#1baf7a;--seq:#2a78d6;--tip-bg:#0b0b0b;--tip-fg:#fff;font:13px/1.5 var(--font-anthropic-sans);color:var(--color-fg);min-width:0}
@media (prefers-color-scheme:dark){:root:where(:not([data-theme="light"])) #cd-root{--s1:#3987e5;--s2:#d95926;--s3:#199e70;--seq:#3987e5;--tip-bg:#f0efec;--tip-fg:#0b0b0b}}
:root[data-theme="dark"] #cd-root{--s1:#3987e5;--s2:#d95926;--s3:#199e70;--seq:#3987e5;--tip-bg:#f0efec;--tip-fg:#0b0b0b}
#cd-root .card{background:var(--color-panel);border:1px solid var(--color-border-line);border-radius:14px;padding:16px;margin-bottom:12px;min-width:0;animation:cd-in .35s ease both}
#cd-root h2{margin:0;font:400 24px var(--font-anthropic-serif)}#cd-root h3{margin:0 0 2px;font:400 17px var(--font-anthropic-serif)}
#cd-root .sub{color:var(--color-fg-muted);font-size:12.5px;margin:0}
#cd-root .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
#cd-root .grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(380px,100%),1fr));gap:12px}
#cd-root .grid2>.card{margin-bottom:0}
#cd-root button,#cd-root a.btn{padding:7px 12px;border-radius:9px;border:1px solid var(--color-border-line);background:var(--color-panel);color:var(--color-fg);font:600 12.5px var(--font-anthropic-sans);cursor:pointer;text-decoration:none;display:inline-block;transition:border-color .15s,transform .1s}
#cd-root button:hover,#cd-root a.btn:hover{border-color:var(--color-fg-muted)}#cd-root button:active{transform:scale(.98)}
#cd-root button.pri{background:var(--color-fg);color:var(--color-bg);border-color:var(--color-fg)}#cd-root button:disabled{opacity:.5;cursor:default}
#cd-root .chips{display:flex;gap:6px;flex-wrap:wrap}#cd-root .chips button{padding:4px 11px;border-radius:999px;font-size:12px}
#cd-root .chips button[aria-pressed=true]{background:var(--color-fg);color:var(--color-bg);border-color:var(--color-fg)}
#cd-root .pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px;font-weight:600;border:1px solid currentColor;white-space:nowrap}
#cd-root .live{color:var(--color-ok)}#cd-root .saved{color:#8a6100}#cd-root .bad{color:var(--color-bad)}#cd-root .muted{color:var(--color-fg-muted)}
#cd-root .kp{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(150px,100%),1fr));gap:10px;margin-top:12px}
#cd-root .kp>div{border:1px solid var(--color-border-line);border-radius:12px;padding:10px 12px;background:var(--color-bg)}
#cd-root .kp b{display:block;font:400 24px var(--font-anthropic-serif);margin-top:2px}#cd-root .kp span{font-size:11.5px;color:var(--color-fg-muted)}
#cd-root .kp em{font-style:normal;font-size:11.5px;color:var(--color-fg-muted)}
#cd-root svg{display:block;width:100%;height:auto;overflow:visible}
#cd-root svg text{font:11px var(--font-anthropic-sans);fill:var(--color-fg-muted)}
#cd-root svg .val{fill:var(--color-fg)}#cd-root svg .grid{stroke:var(--color-border-line);stroke-width:1}
#cd-root svg .hit{fill:transparent;cursor:default}#cd-root svg .hit:hover+.bar,#cd-root svg .bar:hover{opacity:.85}
#cd-root .legend{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--color-fg-muted);margin:6px 0}
#cd-root .legend i{display:inline-block;width:12px;height:3px;border-radius:2px;vertical-align:middle;margin-right:6px}
#cd-root .hm{overflow-x:auto;margin-top:8px}
#cd-root .hm table{border-collapse:separate;border-spacing:2px;font-size:12px;width:100%}
#cd-root .hm th{font-weight:600;color:var(--color-fg-muted);font-size:11px;text-align:left;padding:4px 6px;white-space:nowrap}
#cd-root .hm th.r{text-align:left;max-width:280px;overflow:hidden;text-overflow:ellipsis;font-weight:400;color:var(--color-fg)}
#cd-root .hm td{text-align:center;padding:7px 6px;border-radius:6px;min-width:56px;font-variant-numeric:tabular-nums;cursor:default}
#cd-root .hm td.na{color:var(--color-fg-muted)}
#cd-root .scale{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--color-fg-muted);margin-top:8px}
#cd-root .scale i{display:inline-block;width:120px;height:8px;border-radius:4px;background:linear-gradient(90deg,color-mix(in srgb,var(--seq) 6%,var(--color-panel)),var(--seq))}
#cd-root .ins{border-left:3px solid var(--color-border-line);padding:8px 12px;margin:8px 0;border-radius:0 10px 10px 0;background:var(--color-bg)}
#cd-root .ins.p1{border-left-color:var(--color-bad)}#cd-root .ins.p2{border-left-color:#c77a00}#cd-root .ins.p3{border-left-color:var(--color-ok)}
#cd-root .ins p{margin:2px 0;font-size:12.5px}
#cd-root .msg{margin-top:8px;font-size:12.5px}
#cd-root details summary{cursor:pointer}
#cd-root .tbl{width:100%;border-collapse:collapse;font-size:12px}#cd-root .tbl th,#cd-root .tbl td{text-align:left;padding:5px 8px;border-bottom:1px solid var(--color-border-line)}#cd-root .tbl td.n{text-align:right}
#cd-root .skel{height:12px;border-radius:6px;background:linear-gradient(90deg,var(--color-border-line),var(--color-bg),var(--color-border-line));background-size:200% 100%;animation:cd-sh 1.2s linear infinite;margin:10px 0}
#cd-tip{position:fixed;z-index:9999;pointer-events:none;background:var(--tip-bg,#0b0b0b);color:var(--tip-fg,#fff);font:12px/1.4 var(--font-anthropic-sans,system-ui);padding:6px 9px;border-radius:8px;max-width:320px;white-space:pre-line;opacity:0;transition:opacity .1s}
@keyframes cd-sh{to{background-position:-200% 0}}@keyframes cd-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){#cd-root .card,#cd-root .skel{animation:none}}`;
  const st = document.createElement('style'); st.id = 'cd-css'; st.textContent = css; document.head.appendChild(st);
  const tip = document.createElement('div'); tip.id = 'cd-tip'; tip.setAttribute('role', 'tooltip');
  (document.body ? Promise.resolve() : new Promise((r) => document.addEventListener('DOMContentLoaded', r))).then(() => document.body.appendChild(tip));

  /* ---------- state ---------- */
  const VIEWS = { overview: [], combo: ['Device', 'Channel', 'Browser'], pages: ['URL'] };
  const cacheId = (days, dims) => days + '-' + (dims.length ? dims.map((x) => x.replace(/\W/g, '')).join('_') : 'overview');
  const D = { d: '', status: null, err: null, days: 1, data: {}, loading: false, msg: null, hist: null, tab: 'dash' };
  const tabs = () => `<div class="chips" role="tablist" aria-label="Clarity view" style="margin-top:10px"><button role="tab" data-cd="tab" data-t="dash" aria-pressed="${D.tab === 'dash'}">Dashboard</button><button role="tab" data-cd="tab" data-t="data" aria-pressed="${D.tab === 'data'}">Data tables</button></div>`;
  const links = '<button data-cd="setup">Tokens &amp; sites</button><button data-cd="usage">API usage</button>';
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
  const rootOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; } };
  function domain() {
    try {
      const X = window.SEO, S = X.S, P = window.dash && window.dash.params ? window.dash.params() : {};
      const ps = (X.properties && X.properties(S.custom, S.overrides)) || [];
      const p = ps.find((x) => x.pid === S.pid) || ps.find((x) => x.domain === P.domain) || null;
      return String((p && p.domain) || P.domain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
    } catch (e) { return ''; }
  }
  async function api(qs) {
    const r = await fetch('/api/clarity?' + qs, { credentials: 'same-origin', headers: { 'X-SEOOS-Property': D.d } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'Clarity request failed (' + r.status + ').'); e.quota = j.quota; throw e; }
    return j;
  }
  const cachedIds = () => new Set(((D.status && D.status.cachedViews) || []).filter((c) => Date.now() - Date.parse(c.at) < (D.status.ttlHours || 6) * 3600e3).map((c) => c.id));
  const missing = () => Object.entries(VIEWS).filter(([k, dims]) => !D.data[k + D.days] && !cachedIds().has(cacheId(D.days, dims))).map(([k]) => k);
  async function loadStatus() {
    const d = D.d; D.status = null; D.err = null; render();
    try { D.status = await api('status=1&domain=' + encodeURIComponent(d)); } catch (e) { D.err = e.message; }
    if (D.d !== d) return;
    render();
    if (D.status && D.status.token) { loadViews(true); api('history=1&domain=' + encodeURIComponent(d)).then((j) => { if (D.d === d) { D.hist = j.snapshots || []; render(); } }, () => {}); }
  }
  /** cachedOnly: load only views with a saved answer (no Clarity request). */
  async function loadViews(cachedOnly, fresh) {
    const d = D.d, days = D.days; const ids = cachedIds();
    const todo = Object.entries(VIEWS).filter(([k, dims]) => (fresh || !D.data[k + days]) && (!cachedOnly || ids.has(cacheId(days, dims))));
    if (!todo.length) return;
    D.loading = true; D.msg = null; render();
    for (const [k, dims] of todo) {
      try {
        const j = await api('domain=' + encodeURIComponent(d) + '&days=' + days + (dims.length ? '&dims=' + encodeURIComponent(dims.join(',')) : '') + (fresh ? '&fresh=1' : ''));
        if (D.d !== d) return;
        D.data[k + days] = j; if (j.quota && D.status) D.status.quota = j.quota;
        if (!j.cached && D.status) D.status.cachedViews = (D.status.cachedViews || []).filter((c) => c.id !== cacheId(days, dims)).concat([{ id: cacheId(days, dims), at: j.retrievedAt }]);
      } catch (e) { D.msg = e.message; if (e.quota && D.status) D.status.quota = e.quota; break; }
    }
    D.loading = false; render();
    const ovj = D.data['overview' + days];
    if (days === 1 && ovj && !ovj.cached) api('history=1&domain=' + encodeURIComponent(d)).then((j) => { if (D.d === d) { D.hist = j.snapshots || []; render(); } }, () => {}); // today's snapshot was just saved
  }

  /* ---------- reading Clarity rows ---------- */
  const metric = (j, ...names) => (j && j.metrics || []).find((m) => names.includes(norm(m.name)));
  const num = (row, ...keys) => { if (!row) return null; const ks = Object.keys(row); for (const k of keys) { const h = ks.find((x) => norm(x) === norm(k)); if (h != null && typeof row[h] === 'number') return row[h]; } return null; };
  const dimv = (row, dim) => { const k = Object.keys(row).find((x) => norm(x) === norm(dim)); return k ? String(row[k] == null ? '(not set)' : row[k]) : '(not set)'; };
  const SIG = [
    ['deadclickcount', 'Dead clicks', 10, 'Clicks on elements that did nothing'],
    ['rageclickcount', 'Rage clicks', 2, 'Rapid repeated clicks in one spot'],
    ['quickbackclick', 'Quick backs', 10, 'Opened a page and came straight back'],
    ['excessivescroll', 'Excessive scroll', 5, 'Scrolled far more than expected'],
    ['scripterrorcount', 'Script errors', 5, 'JavaScript errors in the session'],
    ['errorclickcount', 'Error clicks', 2, 'A click followed by a JavaScript error'],
  ];
  function overview(j) {
    const one = (k) => { const m = metric(j, k); return m && m.rows.length ? m.rows[0] : null; };
    const tr = one('traffic'), sc = one('scrolldepth'), en = one('engagementtime');
    return {
      sessions: num(tr, 'totalSessionCount'), bots: num(tr, 'totalBotSessionCount'), users: num(tr, 'distantUserCount', 'distinctUserCount'),
      pps: num(tr, 'PagesPerSessionPercentage', 'pagesPerSession'), scroll: num(sc, 'averageScrollDepth'), active: num(en, 'activeTime'), total: num(en, 'totalTime'),
      sig: SIG.map(([k, label, thr, def]) => ({ k, label, thr, def, pct: num(one(k), 'sessionsWithMetricPercentage'), n: num(one(k), 'subTotal') })),
    };
  }
  /** Session-level dimensions are additive, so one Device × Channel × Browser answer gives every split. */
  function combo(j) {
    const tr = metric(j, 'traffic'); const rows = (tr && tr.rows) || [];
    const by = (dim) => { const m = {}; rows.forEach((r) => { const v = dimv(r, dim); m[v] = (m[v] || 0) + (num(r, 'totalSessionCount') || 0); }); return Object.entries(m).sort((a, b) => b[1] - a[1]); };
    const matrix = {}; rows.forEach((r) => { const a = dimv(r, 'Device'), b = dimv(r, 'Channel'); matrix[a] = matrix[a] || {}; matrix[a][b] = (matrix[a][b] || 0) + (num(r, 'totalSessionCount') || 0); });
    const sigByDevice = {};
    SIG.forEach(([k]) => { const m = metric(j, k); if (!m) return; m.rows.forEach((r) => { const dv = dimv(r, 'Device'); const s = num(r, 'sessionsCount'); const p = num(r, 'sessionsWithMetricPercentage'); if (s == null || p == null) return; const o = (sigByDevice[dv] = sigByDevice[dv] || {}); o[k] = o[k] || { w: 0, s: 0 }; o[k].w += (p / 100) * s; o[k].s += s; }); });
    return { device: by('Device'), channel: by('Channel'), browser: by('Browser'), matrix, sigByDevice };
  }
  function pages(j, site) {
    const map = {};
    const add = (u) => (map[u] = map[u] || { url: u, sessions: null, sig: {} });
    const tr = metric(j, 'traffic'); (tr ? tr.rows : []).forEach((r) => { const u = dimv(r, 'URL'); add(u).sessions = (map[u].sessions || 0) + (num(r, 'totalSessionCount') || 0); });
    SIG.forEach(([k]) => { const m = metric(j, k); if (!m) return; m.rows.forEach((r) => { const u = dimv(r, 'URL'); const p = num(r, 'sessionsWithMetricPercentage'); const s = num(r, 'sessionsCount'); if (p == null) return; const o = add(u); o.sig[k] = p; if (o.sessions == null && s != null) o.sessions = s; }); });
    let list = Object.values(map).filter((x) => x.url && x.url !== '(not set)');
    const other = list.filter((x) => rootOf(x.url) && site && rootOf(x.url) !== site && !rootOf(x.url).endsWith('.' + site)).length;
    list = list.filter((x) => !site || !rootOf(x.url) || rootOf(x.url) === site || rootOf(x.url).endsWith('.' + site));
    return { list: list.sort((a, b) => (b.sessions || 0) - (a.sessions || 0)), otherDomains: other };
  }

  /* ---------- charts (inline SVG, values in labels + tooltips) ---------- */
  const tipAttr = (t) => ` data-tip="${esc(t)}"`;
  function hbars(items, o) { // items [{label, value, tip, thr}]
    o = o || {}; const W = 560, rowH = 28, padL = o.padL || 130, padR = 60; const max = Math.max(o.max || 0, ...items.map((x) => x.value || 0), ...(items.map((x) => x.thr || 0))) || 1;
    const H = items.length * rowH + 8; const sx = (v) => padL + ((W - padL - padR) * v) / max;
    let g = '';
    items.forEach((x, i) => {
      const y = 4 + i * rowH; const w = Math.max(x.value > 0 ? 2 : 0, sx(x.value || 0) - padL);
      g += `<text x="${padL - 8}" y="${y + 17}" text-anchor="end">${esc(String(x.label).slice(0, 22))}</text>`;
      g += `<rect class="hit" x="0" y="${y}" width="${W}" height="${rowH}"${tipAttr(x.tip || x.label + ': ' + x.value)}/>`;
      g += `<path class="bar" d="M${padL},${y + 7} h${Math.max(w - 4, 0)} a4,4 0 0 1 4,4 v6 a4,4 0 0 1 -4,4 h-${Math.max(w - 4, 0)} z" fill="var(--s1)" pointer-events="none"/>`;
      if (x.thr) g += `<line x1="${sx(x.thr)}" x2="${sx(x.thr)}" y1="${y + 3}" y2="${y + rowH - 3}" stroke="var(--color-fg)" stroke-width="1.5" stroke-dasharray="3 2" pointer-events="none"/>`;
      g += `<text class="val" x="${padL + w + 6}" y="${y + 17}">${esc(o.fmt ? o.fmt(x.value) : nf.format(x.value))}</text>`;
    });
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria || 'Bar chart')}">${g}</svg>`;
  }
  function lines(points, series, o) { // points [{x, values:{key:v}}], series [{key,label,color}]
    o = o || {}; const W = 560, H = 210, pl = 44, pr = 12, pt = 10, pb = 26;
    const vals = points.flatMap((p) => series.map((s) => p.values[s.key]).filter((v) => v != null));
    const max = Math.max(...vals, 0) * 1.1 || 1; const n = points.length;
    const sx = (i) => pl + (n === 1 ? (W - pl - pr) / 2 : ((W - pl - pr) * i) / (n - 1)); const sy = (v) => pt + (H - pt - pb) * (1 - v / max);
    let g = '';
    for (let k = 0; k <= 4; k++) { const v = (max * k) / 4; g += `<line class="grid" x1="${pl}" x2="${W - pr}" y1="${sy(v)}" y2="${sy(v)}"/><text x="${pl - 6}" y="${sy(v) + 4}" text-anchor="end">${esc(o.fmt ? o.fmt(v) : nf0.format(v))}</text>`; }
    const every = Math.ceil(n / 8);
    points.forEach((p, i) => { if (i % every === 0 || i === n - 1) g += `<text x="${sx(i)}" y="${H - 6}" text-anchor="middle">${esc(p.x.slice(5))}</text>`; });
    series.forEach((s) => {
      const pts = points.map((p, i) => (p.values[s.key] == null ? null : [sx(i), sy(p.values[s.key])])).filter(Boolean);
      if (pts.length > 1) g += `<polyline fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${pts.map((q) => q.join(',')).join(' ')}"/>`;
      pts.forEach((q) => { g += `<circle cx="${q[0]}" cy="${q[1]}" r="4" fill="${s.color}" stroke="var(--color-panel)" stroke-width="2"/>`; });
    });
    points.forEach((p, i) => { const x0 = n === 1 ? pl : sx(i) - (W - pl - pr) / (2 * Math.max(n - 1, 1)); const w = n === 1 ? W - pl - pr : (W - pl - pr) / Math.max(n - 1, 1); g += `<rect class="hit" x="${x0}" y="${pt}" width="${w}" height="${H - pt - pb}"${tipAttr(p.x + '\n' + series.map((s) => s.label + ': ' + (p.values[s.key] == null ? '—' : (o.fmt ? o.fmt(p.values[s.key]) : nf.format(p.values[s.key])))).join('\n'))}/>`; });
    const legend = series.length > 1 ? `<div class="legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.label)}</span>`).join('')}</div>` : '';
    return legend + `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria || 'Line chart')}">${g}</svg>`;
  }
  function heat(rowsLabels, colLabels, cell, o) { // cell(r,c) -> {v, text, tip} | null
    o = o || {}; const all = []; rowsLabels.forEach((r) => colLabels.forEach((c) => { const x = cell(r, c); if (x && x.v != null) all.push(x.v); }));
    const max = o.max != null ? o.max : Math.max(...all, 0) || 1;
    const body = rowsLabels.map((r) => `<tr><th class="r" title="${esc(r.title || r.label)}">${o.rowHtml ? o.rowHtml(r) : esc(r.label)}</th>${colLabels.map((c) => { const x = cell(r, c); if (!x || x.v == null) return '<td class="na"' + tipAttr((r.label || r) + ' · ' + c.label + ': no data') + '>—</td>'; const t = Math.min(1, x.v / max); const pct = Math.round(6 + t * 94); return `<td style="background:color-mix(in srgb,var(--seq) ${pct}%,var(--color-panel));color:${t > 0.55 ? '#fff' : 'var(--color-fg)'}"${tipAttr(x.tip)}>${esc(x.text)}</td>`; }).join('')}</tr>`).join('');
    return `<div class="hm"><table><thead><tr><th>${esc(o.corner || '')}</th>${colLabels.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div><div class="scale"><span>${esc(o.lo || 'Low')}</span><i></i><span>${esc(o.hi || 'High')}${o.maxLabel ? ' (' + esc(o.maxLabel) + ')' : ''}</span></div>`;
  }

  /* ---------- insights ---------- */
  function insights(ov, cb, pg) {
    const out = [];
    if (ov) ov.sig.forEach((s) => { if (s.pct != null && s.pct >= s.thr) out.push({ p: s.pct >= s.thr * 2 ? 1 : 2, t: s.label + ' in ' + nf.format(s.pct) + '% of sessions', e: (s.n != null ? nf0.format(s.n) + ' sessions · ' : '') + 'threshold ' + s.thr + '%', i: s.def + '. Possible causes (to verify): elements that look clickable, slow or broken interactions, content visitors cannot find.', a: 'Open Clarity recordings filtered by "' + s.label + '", watch 5–10 sessions, list the elements involved.' }); });
    if (ov && ov.scroll != null && ov.scroll < 35) out.push({ p: 2, t: 'Average scroll depth is ' + nf.format(ov.scroll) + '%', e: 'threshold 35%', i: 'Most visitors leave before mid-page, so lower content and calls to action are rarely seen.', a: 'Check scroll heatmaps of the top pages in Clarity and move the main call to action higher.' });
    if (cb && ov) SIG.forEach(([k, label, thr]) => { const all = ov.sig.find((x) => x.k === k); if (!all || all.pct == null) return; Object.entries(cb.sigByDevice).forEach(([dv, o]) => { const x = o[k]; if (!x || x.s < 20) return; const p = (x.w / x.s) * 100; if (p >= thr && p >= all.pct * 1.5) out.push({ p: 2, t: label + ' are concentrated on ' + dv, e: nf.format(p) + '% of ' + nf0.format(x.s) + ' ' + dv + ' sessions vs ' + nf.format(all.pct) + '% overall', i: 'A layout or interaction problem specific to ' + dv + ' screens is likely (hypothesis).', a: 'Filter Clarity recordings and heatmaps to ' + dv + ' and review the top pages.' }); }); });
    if (pg) SIG.slice(0, 3).forEach(([k, label, thr]) => { const top = pg.list.filter((x) => (x.sessions || 0) >= 10 && x.sig[k] != null && x.sig[k] >= thr * 1.5).slice(0, 3); if (top.length) out.push({ p: top.some((x) => x.sig[k] >= thr * 3) ? 1 : 2, t: label + ' hot spots on ' + top.length + ' page' + (top.length > 1 ? 's' : ''), e: top.map((x) => x.url.replace(/^https?:\/\/(www\.)?/, '') + ' ' + nf.format(x.sig[k]) + '%').join('; '), i: 'These pages have a much higher rate than the threshold (' + thr + '%).', a: 'Open each page\'s Clarity heatmap (link in the pages heatmap) and fix the elements involved.' }); });
    if (ov && ov.sessions && ov.bots != null && ov.bots / (ov.sessions + ov.bots) >= 0.3) out.push({ p: 3, t: 'Bots are ' + nf.format((ov.bots / (ov.sessions + ov.bots)) * 100) + '% of recorded sessions', e: nf0.format(ov.bots) + ' bot vs ' + nf0.format(ov.sessions) + ' sessions', i: 'Bot traffic can distort averages in other tools.', a: 'Compare with GA4 sessions for the same days before acting on averages.' });
    return out.sort((a, b) => a.p - b.p);
  }

  /* ---------- render ---------- */
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
  const pctF = (v) => (v == null ? '—' : nf.format(v) + '%');
  const secF = (v) => (v == null ? '—' : nf0.format(Math.round(v)) + ' s');
  function heatLink(u) {
    const id = D.status && D.status.projectId;
    return id ? 'https://clarity.microsoft.com/projects/view/' + encodeURIComponent(id) + '/heatmaps?URL=' + encodeURIComponent(u) : 'https://clarity.microsoft.com/projects';
  }
  function body() {
    const s = D.status; const q = s.quota || { used: 0, limit: 10, left: 10 };
    const ov = D.data['overview' + D.days] ? overview(D.data['overview' + D.days]) : null;
    const cb = D.data['combo' + D.days] ? combo(D.data['combo' + D.days]) : null;
    const pg = D.data['pages' + D.days] ? pages(D.data['pages' + D.days], D.d) : null;
    const miss = missing();
    const loaded = Object.keys(VIEWS).map((k) => D.data[k + D.days]).filter(Boolean);
    const anyLive = loaded.some((j) => !j.cached); const oldest = loaded.map((j) => j.retrievedAt).sort()[0];
    const badge = !loaded.length ? '' : anyLive ? `<span class="pill live">Live from Clarity · ${esc(when(oldest))}</span>` : `<span class="pill saved">Saved answer · ${esc(when(oldest))}</span>`;
    const days = [1, 2, 3].map((n) => `<button data-cd="days" data-n="${n}" aria-pressed="${D.days === n}">Last ${n * 24} h</button>`).join('');
    let h = `<div class="card"><div class="row" style="justify-content:space-between"><div><h2>Clarity</h2><p class="sub">${esc(D.d)} · behaviour, frustration signals and where they happen · window: last ${D.days * 24} hours (UTC, rolling)</p></div><div class="row">${badge}${links}</div></div>${tabs()}
      <div class="row" style="justify-content:space-between;margin-top:10px"><div class="chips" role="group" aria-label="Window">${days}</div>
      <div class="row">${miss.length ? `<button class="pri" data-cd="load" ${D.loading || q.left < miss.length ? 'disabled' : ''}>Load dashboard (uses ${miss.length} of ${q.left} requests left today)</button>` : ''}${loaded.length ? '<button data-cd="csv">Export CSV</button><button data-cd="html">Download HTML report</button>' : ''}${loaded.length && !miss.length ? `<button data-cd="fresh" ${q.left < 3 ? 'disabled' : ''} title="Uses up to 3 Clarity requests">Refresh</button>` : ''}</div></div>
      ${D.msg ? `<p class="msg bad" role="alert">${esc(D.msg)}</p>` : ''}
      ${(s.projectDomains || []).length > 1 ? `<p class="msg saved">This Clarity project tracks several sites (${esc(s.projectDomains.join(', '))}). Overview and split numbers cover the whole project; the pages heatmap shows ${esc(D.d)} pages only.</p>` : ''}
      <p class="sub" style="margin-top:8px">Clarity requests used today for this site: ${q.used} of ${q.limit} (shared with Data tables) · answers are reused for 6 hours.</p>`;
    if (D.loading && !loaded.length) return h + '<div class="skel"></div><div class="skel" style="width:70%"></div></div>';
    if (!loaded.length) return h + '<p class="sub" style="margin-top:14px">Nothing loaded yet for this window.</p></div>';
    // KPIs with change against the previous daily snapshot (24 h windows only)
    const hist = (D.hist || []).slice().sort((a, b) => (a.day < b.day ? -1 : 1));
    const prev = D.days === 1 && hist.length >= 2 ? overview({ metrics: hist[hist.length - 2].metrics }) : null;
    const delta = (cur, p, unit) => (cur == null || p == null || p === 0 ? '' : `<em>${cur >= p ? '▲' : '▼'} ${nf.format(Math.abs(((cur - p) / p) * 100))}% vs ${esc(hist[hist.length - 2].day)}</em>`);
    if (ov) {
      const k = [['Sessions', ov.sessions, nf0.format, 'sessions'], ['Distinct users', ov.users, nf0.format, 'users'], ['Pages / session', ov.pps, nf.format, 'pps'], ['Avg scroll depth', ov.scroll, pctF, 'scroll'], ['Active time', ov.active, secF, 'active'], ['Bot sessions', ov.bots, nf0.format, 'bots']].filter((x) => x[1] != null);
      h += `<div class="kp">${k.map((x) => `<div><span>${esc(x[0])}</span><b>${esc(x[2](x[1]))}</b>${prev ? delta(x[1], prev[x[3]]) : ''}</div>`).join('')}</div>`;
    }
    h += '</div>';
    // charts
    const trend = hist.map((x) => ({ x: x.day, o: overview({ metrics: x.metrics }) }));
    h += '<div class="grid2">';
    h += `<div class="card"><h3>Daily trend</h3><p class="sub">Sessions and users per saved 24-hour snapshot.</p>${trend.length ? lines(trend.map((t) => ({ x: t.x, values: { s: t.o.sessions, u: t.o.users } })), [{ key: 's', label: 'Sessions', color: 'var(--s1)' }, { key: 'u', label: 'Distinct users', color: 'var(--s2)' }], { aria: 'Daily sessions and users' }) + (trend.length < 2 ? '<p class="sub">One snapshot so far — the trend grows by one point each day the 24 h dashboard is loaded.</p>' : '') : '<p class="sub" style="margin-top:10px">No snapshots yet. Loading the "Last 24 h" dashboard saves one per day.</p>'}</div>`;
    h += `<div class="card"><h3>Frustration signals</h3><p class="sub">% of sessions with each signal · dashed line = alert threshold (dashboard heuristic).</p>${ov && ov.sig.some((x) => x.pct != null) ? hbars(ov.sig.filter((x) => x.pct != null).map((x) => ({ label: x.label, value: x.pct, thr: x.thr, tip: x.label + ': ' + nf.format(x.pct) + '% of sessions' + (x.n != null ? ' (' + nf0.format(x.n) + ')' : '') + '\nThreshold ' + x.thr + '% · ' + x.def })), { fmt: pctF, aria: 'Frustration signals' }) : '<p class="sub">Not in this answer.</p>'}</div>`;
    if (trend.length >= 2) h += `<div class="card"><h3>Frustration trend</h3><p class="sub">% of sessions per daily snapshot.</p>${lines(trend.map((t) => ({ x: t.x, values: Object.fromEntries(t.o.sig.slice(0, 3).map((s) => [s.k, s.pct])) })), SIG.slice(0, 3).map((s, i) => ({ key: s[0], label: s[1], color: 'var(--s' + (i + 1) + ')' })), { fmt: pctF, aria: 'Frustration trend' })}</div>`;
    if (cb) {
      h += `<div class="card"><h3>Sessions by device</h3>${hbars(cb.device.map(([l, v]) => ({ label: l, value: v, tip: l + ': ' + nf0.format(v) + ' sessions' })), { fmt: nf0.format, aria: 'Sessions by device' })}</div>`;
      h += `<div class="card"><h3>Sessions by channel</h3>${hbars(cb.channel.slice(0, 10).map(([l, v]) => ({ label: l, value: v, tip: l + ': ' + nf0.format(v) + ' sessions' })), { fmt: nf0.format, aria: 'Sessions by channel' })}</div>`;
      h += `<div class="card"><h3>Sessions by browser</h3>${hbars(cb.browser.slice(0, 8).map(([l, v]) => ({ label: l, value: v, tip: l + ': ' + nf0.format(v) + ' sessions' })), { fmt: nf0.format, aria: 'Sessions by browser' })}</div>`;
    }
    if (pg && pg.list.length) h += `<div class="card"><h3>Top pages by sessions</h3>${hbars(pg.list.slice(0, 10).map((x) => ({ label: x.url.replace(/^https?:\/\/(www\.)?[^/]+/, '') || '/', value: x.sessions || 0, tip: x.url + '\n' + nf0.format(x.sessions || 0) + ' sessions' })), { fmt: nf0.format, padL: 170, aria: 'Top pages' })}</div>`;
    h += '</div>';
    // heatmaps
    if (pg && pg.list.length) {
      const cols = SIG.filter(([k]) => pg.list.some((x) => x.sig[k] != null)).map(([k, label, thr]) => ({ k, label, thr }));
      const rows = pg.list.slice(0, 15).map((x) => ({ label: x.url.replace(/^https?:\/\/(www\.)?[^/]+/, '') || '/', title: x.url, x }));
      h += `<div class="card"><h3>Heatmap · pages × frustration signals</h3><p class="sub">Top ${rows.length} pages by sessions; each cell = % of that page's sessions with the signal, coloured relative to its threshold (darker = further above). Click a page to open its click / scroll heatmap in Clarity${D.status.projectId ? '' : ' (opens your Clarity projects; pick the site there)'}.</p>
        ${cols.length ? heat(rows, cols, (r, c) => { const v = r.x.sig[c.k]; return v == null ? null : { v: v / c.thr, text: nf.format(v) + '%', tip: r.title + '\n' + c.label + ': ' + nf.format(v) + '% of ' + nf0.format(r.x.sessions || 0) + ' sessions (threshold ' + c.thr + '%)' }; }, { corner: 'Page', max: 3, lo: 'Below threshold', hi: '3× threshold or more', rowHtml: (r) => `<a href="${esc(heatLink(r.title))}" target="_blank" rel="noopener noreferrer" title="Open Clarity heatmap for ${esc(r.title)}">${esc(r.label.slice(0, 48))} ↗</a>` }) : '<p class="sub">Clarity returned no per-page frustration data for this window.</p>'}
        ${pg.otherDomains ? `<p class="sub" style="margin-top:6px">${pg.otherDomains} page(s) from other domains in this Clarity project are hidden.</p>` : ''}</div>`;
    }
    if (cb) {
      const devs = cb.device.map(([l]) => ({ label: l })); const chans = cb.channel.slice(0, 8).map(([l]) => ({ label: l }));
      const tot = cb.device.reduce((a, x) => a + x[1], 0) || 1;
      h += '<div class="grid2">';
      h += `<div class="card"><h3>Heatmap · device × channel</h3><p class="sub">Sessions for each combination (darker = more).</p>${heat(devs, chans, (r, c) => { const v = (cb.matrix[r.label] || {})[c.label]; return v ? { v, text: nf0.format(v), tip: r.label + ' · ' + c.label + ': ' + nf0.format(v) + ' sessions (' + nf.format((v / tot) * 100) + '% of all)' } : null; }, { corner: 'Device', lo: 'Fewer', hi: 'More sessions' })}</div>`;
      const cols = SIG.filter(([k]) => Object.values(cb.sigByDevice).some((o) => o[k])).map(([k, label, thr]) => ({ k, label, thr }));
      if (cols.length) h += `<div class="card"><h3>Heatmap · device × frustration signals</h3><p class="sub">% of each device's sessions with the signal, relative to its threshold.</p>${heat(devs, cols, (r, c) => { const x = (cb.sigByDevice[r.label] || {})[c.k]; if (!x || !x.s) return null; const p = (x.w / x.s) * 100; return { v: p / c.thr, text: nf.format(p) + '%', tip: r.label + ' · ' + c.label + ': ' + nf.format(p) + '% of ' + nf0.format(x.s) + ' sessions (threshold ' + c.thr + '%)' }; }, { corner: 'Device', max: 3, lo: 'Below threshold', hi: '3× threshold or more' })}</div>`;
      h += '</div>';
    }
    // insights
    const ins = insights(ov, cb, pg);
    h += `<div class="card"><h3>What happened, why, and what to do</h3>${ins.length ? ins.map((x) => `<div class="ins p${x.p}"><b>${esc(x.t)}</b><p><span class="muted">Evidence:</span> ${esc(x.e)}</p><p><span class="muted">Interpretation:</span> ${esc(x.i)}</p><p><span class="muted">Next step:</span> ${esc(x.a)}</p><p class="muted">Priority ${x.p === 1 ? 'high' : x.p === 2 ? 'medium' : 'low'} · rule-based</p></div>`).join('') : '<p class="sub">Nothing crosses the alert thresholds in this window.</p>'}
      <details><summary class="muted">How this is calculated</summary><p class="sub">Source: Microsoft Clarity Data Export API (aggregates only; no click coordinates). Thresholds are dashboard heuristics, not Clarity or industry standards: ${SIG.map((x) => x[1] + ' ≥ ' + x[2] + '%').join(', ')}; scroll depth &lt; 35%; a device is flagged when its rate is ≥ 1.5× the overall rate with ≥ 20 sessions; a page when its rate is ≥ 1.5× the threshold with ≥ 10 sessions. Device, channel and browser splits come from one Device × Channel × Browser answer (session-level dimensions add up). URL query strings are removed for privacy.</p></details></div>`;
    return h;
  }
  function render() {
    const root = document.getElementById('cd-root'); if (!root) return;
    let h;
    if (!D.d) h = '<div class="card"><p class="sub">Choose a website first.</p></div>';
    else if (D.err) h = `<div class="card"><h2>Clarity</h2><p class="msg bad">${esc(D.err)}</p><button data-cd="retry">Try again</button></div>`;
    else if (!D.status) h = '<div class="card"><div class="skel"></div><div class="skel" style="width:60%"></div></div>';
    else if (!D.status.token) h = `<div class="card"><h2>Clarity</h2><p class="sub" style="margin-top:6px">${esc(D.d)} has no Clarity token yet, so there is nothing to chart.</p><p class="sub">Add the token for this site's Clarity project in <b>Connections &amp; settings → Microsoft Clarity</b> (paste → Save token) or in Vercel as <code>${esc(D.status.envName)}</code>.</p><div class="row" style="margin-top:10px">${links}</div></div>`;
    else if (D.tab === 'data') h = `<div class="card"><div class="row" style="justify-content:space-between"><div><h2>Clarity</h2><p class="sub">${esc(D.d)} · every metric Clarity returns, by view, with CSV export and the daily history</p></div><div class="row">${links}</div></div>${tabs()}</div><div id="cl-root" data-mode="data"></div>`;
    else h = body();
    root.innerHTML = h;
  }
  function exportRows() {
    const out = [['section', 'label', 'column', 'value']];
    const ov = D.data['overview' + D.days] && overview(D.data['overview' + D.days]);
    const cb = D.data['combo' + D.days] && combo(D.data['combo' + D.days]);
    const pg = D.data['pages' + D.days] && pages(D.data['pages' + D.days], D.d);
    if (ov) { ['sessions', 'users', 'pps', 'scroll', 'active', 'total', 'bots'].forEach((k) => out.push(['overview', k, '', ov[k]])); ov.sig.forEach((s) => out.push(['frustration', s.label, '% sessions', s.pct])); }
    if (cb) { cb.device.forEach(([l, v]) => out.push(['device', l, 'sessions', v])); cb.channel.forEach(([l, v]) => out.push(['channel', l, 'sessions', v])); cb.browser.forEach(([l, v]) => out.push(['browser', l, 'sessions', v])); Object.entries(cb.matrix).forEach(([a, o]) => Object.entries(o).forEach(([b, v]) => out.push(['device x channel', a, b, v]))); Object.entries(cb.sigByDevice).forEach(([dv, o]) => Object.entries(o).forEach(([k, x]) => out.push(['device x signal', dv, k, x.s ? (x.w / x.s) * 100 : '']))); }
    if (pg) pg.list.forEach((x) => { out.push(['page', x.url, 'sessions', x.sessions]); Object.entries(x.sig).forEach(([k, v]) => out.push(['page x signal', x.url, k, v])); });
    return out;
  }
  function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
  function htmlReport() {
    const root = document.getElementById('cd-root'); if (!root) return;
    const clone = root.cloneNode(true); clone.querySelectorAll('button,.chips').forEach((b) => b.remove());
    const cs = getComputedStyle(root); const v = (n, f) => cs.getPropertyValue(n).trim() || f;
    const vars = `--color-panel:${v('--color-panel', '#fff')};--color-bg:${v('--color-bg', '#f4f7f9')};--color-fg:${v('--color-fg', '#111')};--color-fg-muted:${v('--color-fg-muted', '#666')};--color-border-line:${v('--color-border-line', '#ddd')};--color-ok:${v('--color-ok', '#1e7a4d')};--color-bad:${v('--color-bad', '#b3261e')};--font-anthropic-sans:system-ui,sans-serif;--font-anthropic-serif:Georgia,serif`;
    const doc = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Clarity dashboard · ${esc(D.d)}</title><style>body{margin:0;padding:20px;background:${v('--color-bg', '#f4f7f9')};${vars}}${css}</style></head><body><div id="cd-root" style="${vars}">${clone.innerHTML}<p class="sub">Exported ${esc(new Date().toLocaleString())} from Dashboard OS · Source: Microsoft Clarity Data Export API.</p></div></body></html>`;
    download('clarity-dashboard-' + D.d + '-' + D.days * 24 + 'h-' + new Date().toISOString().slice(0, 10) + '.html', doc, 'text/html');
  }
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest && ev.target.closest('#cd-root [data-cd]'); if (!b) return;
    const a = b.dataset.cd;
    if (a === 'days') { D.days = Number(b.dataset.n); D.msg = null; render(); loadViews(true); }
    else if (a === 'load') loadViews(false);
    else if (a === 'fresh') { if (confirm('Reload the dashboard from Clarity? This uses up to 3 of the ' + ((D.status.quota || {}).left) + ' requests left today for ' + D.d + '.')) loadViews(false, true); }
    else if (a === 'retry') loadStatus();
    else if (a === 'csv') { const q = (x) => '"' + String(x == null ? '' : x).replace(/"/g, '""') + '"'; download('clarity-dashboard-' + D.d + '-' + D.days * 24 + 'h.csv', exportRows().map((r) => r.map(q).join(',')).join('\n'), 'text/csv'); }
    else if (a === 'html') htmlReport();
    else if (a === 'tab') { D.tab = b.dataset.t; render(); if (window.SEOCLARITY) setTimeout(() => window.SEOCLARITY.tick(), 0); }
    else if (a === 'setup') { go('settings', () => document.getElementById('cl-set')); }
    else if (a === 'usage') { if (window.SEOTRACK && window.SEOTRACK.filter) window.SEOTRACK.filter('Clarity'); go('apitrack', () => { const c = document.querySelector('#at-root [data-at-src="Clarity"]'); if (c && c.getAttribute('aria-pressed') !== 'true') c.click(); return c; }); }
  });
  /** Switch section, then run `after` once its content is on the page (scrolls it into view when it returns an element). */
  function go(section, after) {
    try { window.SEO.act.show_section(section, { noUndo: true }); window.SEO.render(); } catch (e) { return; }
    let n = 0; const iv = setInterval(() => { const el = after && after(); if (el || ++n > 40) { clearInterval(iv); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, 150);
  }
  // tooltips for any [data-tip] inside the dashboard
  document.addEventListener('mousemove', (ev) => {
    const t = ev.target.closest && ev.target.closest('#cd-root [data-tip]');
    if (!t) { tip.style.opacity = '0'; return; }
    tip.textContent = t.getAttribute('data-tip'); tip.style.opacity = '1';
    const x = Math.min(ev.clientX + 14, window.innerWidth - tip.offsetWidth - 8), y = Math.min(ev.clientY + 14, window.innerHeight - tip.offsetHeight - 8);
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  });

  /* ---------- sidebar section ---------- */
  const SEC = { key: 'claritydash', label: 'Clarity', desc: 'Microsoft Clarity: dashboard (trends, frustration signals, devices, channels, pages, data heatmaps with links to Clarity heatmaps) and data tables.' };
  function register() {
    const X = window.SEO; if (!X || !X.SECTIONS || !X.act || !login()) return false;
    if (!Object.prototype.hasOwnProperty.call(X.SECTIONS, SEC.key)) Object.defineProperty(X.SECTIONS, SEC.key, { enumerable: false, configurable: true, value: { label: SEC.label, ix: '', desc: SEC.desc, need: () => [], render: () => '<div id="cd-root"></div>' } });
    // the old "Clarity (UX)" menu key, so a saved view or link to it still opens Clarity (no sidebar button)
    if (!Object.prototype.hasOwnProperty.call(X.SECTIONS, 'clarity')) Object.defineProperty(X.SECTIONS, 'clarity', { enumerable: false, configurable: true, value: { label: SEC.label, ix: '', desc: SEC.desc, need: () => [], render: () => '<div id="cd-root"></div>' } });
    return true;
  }
  function navFix() {
    const nav = document.getElementById('so-nav'); if (!nav || !window.SEO) return;
    if (!document.getElementById('nav-' + SEC.key)) {
      const b = document.createElement('button'); b.dataset.act = 'nav'; b.dataset.s = SEC.key; b.id = 'nav-' + SEC.key;
      b.innerHTML = '<span class="ix">00</span><span class="lb">' + esc(SEC.label) + '</span>';
      const anchor = document.getElementById('nav-apitrack') || document.getElementById('nav-logins') || document.getElementById('nav-settings');
      if (anchor && anchor.parentNode === nav) nav.insertBefore(b, anchor); else nav.appendChild(b);
      let n = 1; nav.querySelectorAll('button[data-s]').forEach((x) => { const ix = x.querySelector('.ix'); if (ix) ix.textContent = String(n).padStart(2, '0'); n++; });
    }
    const old = document.getElementById('nav-clarity'); if (old) old.remove();
    const b = document.getElementById('nav-' + SEC.key); if (b) b.setAttribute('aria-current', window.SEO.S && (window.SEO.S.section === SEC.key || window.SEO.S.section === 'clarity') ? 'page' : 'false');
  }
  function tick() {
    if (!register()) return;
    navFix();
    if (!(window.SEO.S && (window.SEO.S.section === SEC.key || window.SEO.S.section === 'clarity'))) return;
    const root = document.getElementById('cd-root'); if (!root) return;
    const d = domain();
    if (d !== D.d) { D.d = d; D.data = {}; D.hist = null; D.msg = null; if (d) loadStatus(); else render(); return; }
    if (!root.firstChild) render();
  }
  let tm = 0;
  const inShell = (m) => { const n = m.target; return !!(n && n.closest && (n.closest('#so-work') || n.closest('#so-nav')) && !n.closest('#cd-root')); };
  new MutationObserver((ms) => { if (ms.some(inShell)) { try { tick(); } catch (e) { /* next tick */ } } clearTimeout(tm); tm = setTimeout(tick, 80); }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(tick, 1000);
  const boot = setInterval(() => {
    if (!register()) return; clearInterval(boot); navFix();
    if ((location.hash === '#claritydash' || location.hash === '#clarity') && window.SEO.S.section !== SEC.key) { try { window.SEO.act.show_section(SEC.key, { noUndo: true }); window.SEO.render(); } catch (e) { /* ignore */ } }
  }, 250);
  window.SEOCLARITYDASH = { overview, combo, pages, insights, state: D };
})();
