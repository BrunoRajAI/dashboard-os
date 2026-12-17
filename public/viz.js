/* SEO OS — Google-first charts.
   1) Overview: "Google performance" panel at the top with Search Console and GA4 daily trends (selected vs comparison
      period), metric switches, and top queries / top pages bars. All values come from the live GA4 / Search Console rows.
   2) Assistant: when a request mentions a metric ("show clicks for the last 90 days", "top queries", "sessions trend",
      "AI mentions"), a chart built from the same data is added to the conversation. Nothing is estimated. */
(function () {
  'use strict';
  const SEO = () => window.SEO;
  const ready = () => !!(SEO() && SEO().S && SEO().curModel && SEO().properties && window.dash && SEO().render);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const css = `
#ov-google{gap:14px}
#ov-google .vz-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px}
.vz-panel{border:1px solid var(--so-line,var(--color-border-line));border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:10px;min-width:0;background:var(--so-panel,var(--color-panel))}
.vz-head{display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap}
.vz-head h4{margin:0;font-size:13.5px}.vz-head small{display:block;color:var(--color-fg-muted);font-size:11.5px;margin-top:2px}
.vz-tabs{display:inline-flex;gap:2px;padding:2px;border-radius:999px;background:var(--so-soft,rgba(0,0,0,.05));flex-wrap:wrap}
.vz-tabs button{border:0;background:none;padding:4px 10px;border-radius:999px;font:12px var(--font-anthropic-sans);color:var(--color-fg-muted);cursor:pointer}
.vz-tabs button[aria-pressed="true"]{background:var(--so-panel,var(--color-panel));color:var(--color-fg);box-shadow:0 1px 2px rgba(0,0,0,.08);font-weight:600}
.vz-big{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.vz-big b{font:400 28px var(--font-anthropic-serif)}
.vz-big .up{color:var(--color-ok)}.vz-big .down{color:var(--color-bad)}.vz-big span{font-size:12.5px}
.vz-svg{width:100%;height:auto;display:block;overflow:visible}
.vz-svg text{font:10.5px var(--font-anthropic-sans);fill:var(--color-fg-muted)}
.vz-svg .grid{stroke:var(--cds-chart-grid,#ece6db);stroke-width:1}
.vz-svg .cur{fill:none;stroke:var(--so-s1,#2f5d9e);stroke-width:2.2;stroke-linejoin:round;stroke-linecap:round}
.vz-svg .cmp{fill:none;stroke:var(--cds-chart-muted,#b9b4aa);stroke-width:1.6;stroke-dasharray:4 4}
.vz-svg .area{fill:var(--so-s1,#2f5d9e);opacity:.08}
.vz-svg .hv rect{fill:transparent}.vz-svg .hv circle{opacity:0;fill:var(--so-s1,#2f5d9e);stroke:var(--so-panel,#fff);stroke-width:2}.vz-svg .hv line{opacity:0;stroke:var(--color-fg-muted);stroke-width:1;stroke-dasharray:2 3}
.vz-svg .hv:hover circle,.vz-svg .hv:hover line,.vz-svg .hv:focus circle{opacity:1}
.so[data-motion="on"] .vz-svg .cur{stroke-dasharray:2000;stroke-dashoffset:2000;animation:vzdraw 1s ease-out forwards}
@keyframes vzdraw{to{stroke-dashoffset:0}}
@media (prefers-reduced-motion:reduce){.vz-svg .cur{animation:none!important;stroke-dasharray:none!important;stroke-dashoffset:0!important}}
.vz-leg{display:flex;gap:14px;font-size:11.5px;color:var(--color-fg-muted);flex-wrap:wrap}
.vz-leg i{display:inline-block;width:14px;height:0;border-top:2.2px solid var(--so-s1,#2f5d9e);vertical-align:middle;margin-right:5px}
.vz-leg i.c{border-top:1.6px dashed var(--cds-chart-muted,#b9b4aa)}
.vz-bars{display:flex;flex-direction:column;gap:7px}
.vz-bar{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 10px;font-size:12.5px}
.vz-bar .l{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vz-bar .v{text-align:right;font-variant-numeric:tabular-nums}
.vz-bar .t{grid-column:1/-1;height:6px;border-radius:3px;background:var(--so-soft,rgba(0,0,0,.05));overflow:hidden}
.vz-bar .t i{display:block;height:100%;border-radius:3px;background:var(--so-s3,#3f8a6b);transform-origin:left;animation:vzgrow .6s ease-out both}
.so[data-motion="off"] .vz-bar .t i{animation:none}
@keyframes vzgrow{from{transform:scaleX(0)}}
.vz-note{font-size:11.5px;color:var(--color-fg-muted);line-height:1.45}
.vz-empty{padding:18px;border:1px dashed var(--so-line,var(--color-border-line));border-radius:12px;text-align:center;font-size:13px;color:var(--color-fg-muted)}
.vz-msg{display:flex;flex-direction:column;gap:6px;margin-top:2px}
.vz-msg .vz-big b{font-size:22px}
.vz-msg + .vz-msg{margin-top:10px;padding-top:10px;border-top:1px dashed var(--so-line,var(--color-border-line))}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const ls = { get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } } };
  const UI = Object.assign({ gsc: 'clicks', ga4: 'sessions', q: 'clicks' }, ls.get('seoos_vz', {}));

  /* ---------- metrics ---------- */
  const nf = (d) => new Intl.NumberFormat('en-US', { maximumFractionDigits: d });
  const fmtN = (v) => (v == null ? '—' : Math.abs(v) >= 100000 ? nf(1).format(v / 1000) + 'K' : nf(0).format(v));
  const MET = {
    clicks: { src: 'gsc', label: 'Clicks', unit: 'clicks', fmt: fmtN, sum: (rs) => rs.reduce((s, r) => s + (+r.clicks || 0), 0), day: (r) => +r.clicks || 0 },
    impressions: { src: 'gsc', label: 'Impressions', unit: 'impressions', fmt: fmtN, sum: (rs) => rs.reduce((s, r) => s + (+r.impressions || 0), 0), day: (r) => +r.impressions || 0 },
    ctr: { src: 'gsc', label: 'CTR', unit: '', rate: true, fmt: (v) => (v == null ? '—' : (v * 100).toFixed(2) + '%'), sum: (rs) => { const i = rs.reduce((s, r) => s + (+r.impressions || 0), 0); return i ? rs.reduce((s, r) => s + (+r.clicks || 0), 0) / i : null; }, day: (r) => (+r.impressions ? (+r.clicks || 0) / +r.impressions : null) },
    position: { src: 'gsc', label: 'Avg. position', unit: '', invert: true, fmt: (v) => (v == null ? '—' : v.toFixed(1)), sum: (rs) => { const i = rs.reduce((s, r) => s + (+r.impressions || 0), 0); return i ? rs.reduce((s, r) => s + (+r.position || 0) * (+r.impressions || 0), 0) / i : null; }, day: (r) => (r.position == null ? null : +r.position) },
    sessions: { src: 'ga4', label: 'Organic sessions', unit: 'sessions', fmt: fmtN, sum: (rs) => rs.reduce((s, r) => s + (+r.sessions || 0), 0), day: (r) => +r.sessions || 0 },
    key_events: { src: 'ga4', label: 'Key events', unit: 'key events', fmt: fmtN, sum: (rs) => rs.reduce((s, r) => s + (+r.key_events || 0), 0), day: (r) => +r.key_events || 0 },
    conv_rate: { src: 'ga4', label: 'Conversion rate', unit: '', rate: true, fmt: (v) => (v == null ? '—' : (v * 100).toFixed(2) + '%'), sum: (rs) => { const s = rs.reduce((a, r) => a + (+r.sessions || 0), 0); return s ? rs.reduce((a, r) => a + (+r.key_events || 0), 0) / s : null; }, day: (r) => (+r.sessions ? (+r.key_events || 0) / +r.sessions : null) },
    revenue: { src: 'ga4', label: 'Organic revenue', unit: '', fmt: (v) => (v == null ? '—' : '$' + nf(0).format(v)), sum: (rs) => rs.reduce((s, r) => s + (+r.revenue || 0), 0), day: (r) => +r.revenue || 0 },
  };
  const GSC_TABS = ['clicks', 'impressions', 'ctr', 'position'], GA4_TABS = ['sessions', 'key_events', 'conv_rate', 'revenue'];
  const SHORT = { clicks: 'Clicks', impressions: 'Impressions', ctr: 'CTR', position: 'Position', sessions: 'Sessions', key_events: 'Key events', conv_rate: 'Conv. rate', revenue: 'Revenue' };

  const addDay = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const daysOf = (a, b) => { const o = []; if (!a || !b) return o; for (let d = a; d <= b && o.length < 800; d = addDay(d, 1)) o.push(d); return o; };
  const short = (d) => { const x = new Date(d + 'T00:00:00Z'); return x.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }); };
  function ctx() {
    const S = SEO().S, m = SEO().curModel, P = window.dash.params();
    const p = m.prop; const imp = (p && S.imports[p.pid]) || {};
    return { p, P, gsc: imp.gsc || null, ga4: imp.ga4 || null, cur: { start: P.start, end: P.end }, cmp: P.cmp_start ? { start: P.cmp_start, end: P.cmp_end } : null };
  }
  function series(c, key) {
    const M = MET[key]; const src = c[M.src]; if (!src || !src.rows) return null;
    const by = {}; src.rows.forEach((r) => { if (r.date) by[r.date] = r; });
    const pick = (r) => { const ds = daysOf(r.start, r.end); return ds.map((d) => ({ d, v: by[d] ? M.day(by[d]) : null })); };
    const inRange = (r) => src.rows.filter((x) => x.date >= r.start && x.date <= r.end);
    const cur = pick(c.cur), cmp = c.cmp ? pick(c.cmp) : null;
    const tc = M.sum(inRange(c.cur)), tp = c.cmp ? M.sum(inRange(c.cmp)) : null;
    const hasCur = cur.some((x) => x.v != null), hasCmp = cmp && cmp.some((x) => x.v != null);
    return { M, cur, cmp: hasCmp ? cmp : null, total: hasCur ? tc : null, prev: hasCmp ? tp : null, live: !!src.live, name: src.name };
  }
  function deltaHtml(s) {
    if (s.total == null || s.prev == null) return '<span class="vz-note">No comparison data</span>';
    const M = s.M; const d = s.total - s.prev;
    const good = M.invert ? d < 0 : d > 0, bad = M.invert ? d > 0 : d < 0;
    const txt = M.rate ? (d >= 0 ? '+' : '−') + Math.abs(d * 100).toFixed(2) + ' pp' : M.invert ? (d >= 0 ? '+' : '−') + Math.abs(d).toFixed(1) : (d >= 0 ? '+' : '−') + fmtN(Math.abs(d)) + (s.prev ? ` (${d >= 0 ? '+' : '−'}${Math.abs((d / s.prev) * 100).toFixed(1)}%)` : '');
    return `<span class="${good ? 'up' : bad ? 'down' : ''}">${txt}</span><span class="vz-note">vs ${esc(M.fmt(s.prev))} in comparison period</span>`;
  }

  /* ---------- SVG line chart ---------- */
  function lineSvg(s, opts) {
    const W = (opts && opts.w) || 400, H = (opts && opts.h) || 170, L = 40, R = 8, T = 8, B = 22;
    const vals = s.cur.map((x) => x.v).concat(s.cmp ? s.cmp.map((x) => x.v) : []).filter((v) => v != null);
    if (!vals.length) return '<div class="vz-empty">No daily data in this period yet. Search Console data usually lags 2–3 days.</div>';
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (!s.M.invert) lo = Math.min(0, lo);
    if (hi === lo) hi = lo + 1;
    const pad = (hi - lo) * 0.08; if (s.M.invert) { lo = Math.max(0, lo - pad); } hi += pad;
    const n = Math.max(s.cur.length, s.cmp ? s.cmp.length : 0);
    const X = (i) => L + (n <= 1 ? 0 : (i / (n - 1)) * (W - L - R));
    const Y = (v) => (s.M.invert ? T + ((v - lo) / (hi - lo)) * (H - T - B) : H - B - ((v - lo) / (hi - lo)) * (H - T - B));
    const path = (arr) => { let d = '', on = false; arr.forEach((x, i) => { if (x.v == null) { on = false; return; } d += (on ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(x.v).toFixed(1); on = true; }); return d; };
    const ticks = [0, 1, 2, 3].map((k) => lo + ((hi - lo) * k) / 3);
    const grid = ticks.map((v) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text x="${L - 6}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end">${esc(s.M.fmt(v))}</text>`).join('');
    const xl = [0, Math.floor((s.cur.length - 1) / 2), s.cur.length - 1].filter((v, i, a) => a.indexOf(v) === i).map((i) => `<text x="${X(i).toFixed(1)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === s.cur.length - 1 ? 'end' : 'middle'}">${esc(short(s.cur[i].d))}</text>`).join('');
    const curPath = path(s.cur);
    const firstI = s.cur.findIndex((x) => x.v != null), lastI = s.cur.length - 1 - [...s.cur].reverse().findIndex((x) => x.v != null);
    const area = !s.M.invert && firstI >= 0 ? `<path class="area" d="${curPath} L${X(lastI).toFixed(1)} ${H - B} L${X(firstI).toFixed(1)} ${H - B} Z"/>` : '';
    const step = (W - L - R) / Math.max(1, n - 1);
    const hv = s.cur.map((x, i) => {
      const c = s.cmp && s.cmp[i];
      const tip = `${short(x.d)}: ${x.v == null ? 'no data' : s.M.fmt(x.v)}${c ? ` · comparison ${short(c.d)}: ${c.v == null ? 'no data' : s.M.fmt(c.v)}` : ''}`;
      return `<g class="hv" tabindex="-1"><title>${esc(tip)}</title><rect x="${(X(i) - step / 2).toFixed(1)}" y="${T}" width="${step.toFixed(1)}" height="${H - T - B}"/>${x.v == null ? '' : `<line x1="${X(i).toFixed(1)}" x2="${X(i).toFixed(1)}" y1="${T}" y2="${H - B}"/><circle cx="${X(i).toFixed(1)}" cy="${Y(x.v).toFixed(1)}" r="4"/>`}</g>`;
    }).join('');
    return `<svg class="vz-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(s.M.label)} by day">${grid}${area}${s.cmp ? `<path class="cmp" d="${path(s.cmp)}"/>` : ''}<path class="cur" d="${curPath}"/>${xl}${hv}</svg>
      <div class="vz-leg"><span><i></i>${esc(s.M.label)}, ${esc(short(s.cur[0].d))} – ${esc(short(s.cur[s.cur.length - 1].d))}</span>${s.cmp ? `<span><i class="c"></i>Comparison, ${esc(short(s.cmp[0].d))} – ${esc(short(s.cmp[s.cmp.length - 1].d))}</span>` : ''}</div>`;
  }
  const bars = (items, fmt) => {
    const max = Math.max(1, ...items.map((x) => x.v || 0));
    return `<div class="vz-bars">${items.map((x, i) => `<div class="vz-bar" title="${esc(x.l)}${x.sub ? ' · ' + esc(x.sub) : ''}"><span class="l">${esc(x.l)}</span><span class="v">${esc(fmt(x.v))}${x.sub ? ` <span class="vz-note">${esc(x.sub)}</span>` : ''}</span><span class="t"><i style="width:${((x.v || 0) / max) * 100}%;animation-delay:${i * 40}ms"></i></span></div>`).join('')}</div>`;
  };
  function topList(c, dim, by, n) {
    const g = c.gsc; if (!g || !g.qrows || !g.qrange || g.qrange[0] !== c.cur.start || g.qrange[1] !== c.cur.end) return null;
    const a = {};
    g.qrows.forEach((r) => { const k = r[dim]; if (!k) return; const o = (a[k] = a[k] || { k, clicks: 0, imp: 0, pw: 0 }); o.clicks += +r.clicks || 0; o.imp += +r.impressions || 0; o.pw += (+r.position || 0) * (+r.impressions || 0); });
    const list = Object.values(a).sort((x, y) => (by === 'impressions' ? y.imp - x.imp : y.clicks - x.clicks || y.imp - x.imp)).slice(0, n || 10);
    const sh = (u) => String(u).replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') || '/';
    return list.map((o) => ({ l: dim === 'page' ? sh(o.k) : o.k, v: by === 'impressions' ? o.imp : o.clicks, sub: (by === 'impressions' ? fmtN(o.clicks) + ' clicks' : fmtN(o.imp) + ' impr.') + ' · pos ' + (o.imp ? (o.pw / o.imp).toFixed(1) : '—') }));
  }

  /* ---------- Overview panel ---------- */
  const tabs = (name, keys, sel) => `<div class="vz-tabs" role="group" aria-label="Metric">${keys.map((k) => `<button data-vz="${name}" data-k="${k}" aria-pressed="${k === sel}">${esc(SHORT[k] || MET[k].label)}</button>`).join('')}</div>`;
  function panel(c, which) {
    const sel = which === 'gsc' ? UI.gsc : UI.ga4; const s = series(c, sel);
    const title = which === 'gsc' ? 'Google Search (Search Console)' : 'Organic visits (GA4)';
    if (!s) return `<div class="vz-panel"><div class="vz-head"><div><h4>${title}</h4></div></div><div class="vz-empty">${c[which] ? 'Loading…' : (which === 'gsc' ? 'No Search Console property is linked to this property.' : 'No GA4 property is linked to this property.') + ' Open the Google button at the bottom to choose one.'}</div></div>`;
    return `<div class="vz-panel"><div class="vz-head"><div><h4>${title}</h4><small>${esc(s.name || '')}</small></div>${tabs(which, which === 'gsc' ? GSC_TABS : GA4_TABS, sel)}</div>
      <div class="vz-big"><b>${esc(s.M.fmt(s.total))}</b>${deltaHtml(s)}</div>${lineSvg(s)}</div>`;
  }
  function overviewHtml(c) {
    const any = c.gsc || c.ga4;
    if (!any) return `<div class="so-card span2" id="ov-google" data-card="ov-google"><div class="so-card-h"><div><h3>Google performance</h3><p class="note">Primary source: Search Console and GA4</p></div></div><div class="vz-empty"><b>GA4 and Search Console aren’t loaded for this property.</b><br>Connect Google (button at the bottom of the page) and choose the GA4 property and Search Console site.<div style="margin-top:8px"><button class="btn primary" data-src="connect">Connect Google</button></div></div></div>`;
    const tq = topList(c, 'query', UI.q, 10), tp = topList(c, 'page', 'clicks', 10);
    return `<div class="so-card span2" id="ov-google" data-card="ov-google"><div class="so-card-h"><div><h3>Google performance</h3><p class="note">Primary source · ${esc(SEO().rangeLabel(c.cur))}${c.cmp ? ' vs ' + esc(SEO().rangeLabel(c.cmp)) : ''} · hover the lines for daily values</p></div></div>
      <div class="so-badges"><span class="so-badge imp">Search Console + GA4 (live)</span></div>
      <div class="vz-cols">${panel(c, 'gsc')}${panel(c, 'ga4')}</div>
      ${c.gsc ? `<div class="vz-cols"><div class="vz-panel"><div class="vz-head"><div><h4>Top search queries</h4><small>Search Console · selected period</small></div>${`<div class="vz-tabs" role="group" aria-label="Rank by"><button data-vz="q" data-k="clicks" aria-pressed="${UI.q === 'clicks'}">Clicks</button><button data-vz="q" data-k="impressions" aria-pressed="${UI.q === 'impressions'}">Impressions</button></div>`}</div>${tq ? (tq.length ? bars(tq, fmtN) : '<div class="vz-empty">No queries in this period.</div>') : '<div class="vz-empty">Loading queries…</div>'}</div>
        <div class="vz-panel"><div class="vz-head"><div><h4>Top landing pages from search</h4><small>Search Console clicks · selected period</small></div></div>${tp ? (tp.length ? bars(tp, fmtN) : '<div class="vz-empty">No pages in this period.</div>') : '<div class="vz-empty">Loading pages…</div>'}</div></div>` : ''}
      <p class="vz-note">Search Console counts clicks and impressions from Google Search (web); GA4 counts sessions from the Organic Search channel. Query and page lists exclude anonymized queries.</p></div>`;
  }
  function placeOverview() {
    if (!ready() || SEO().S.section !== 'overview') return;
    const grid = document.getElementById('kpi-grid'); if (!grid) return;
    const c = ctx(); const html = overviewHtml(c);
    const sig = html.length + '|' + JSON.stringify(UI) + '|' + c.P.start + c.P.end + (c.gsc ? c.gsc.at : '') + (c.ga4 ? c.ga4.at : '');
    let el = document.getElementById('ov-google');
    if (el && el.dataset.sig === sig) return;
    const tmp = document.createElement('div'); tmp.innerHTML = html; const n = tmp.firstElementChild; n.dataset.sig = sig;
    if (el) el.replaceWith(n); else grid.parentNode.insertBefore(n, grid);
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-vz]'); if (!b) return;
    UI[b.dataset.vz] = b.dataset.k; ls.set('seoos_vz', UI); placeOverview();
  });

  /* ---------- charts in the assistant ---------- */
  const WORDS = [
    ['ctr', /\bctr\b|click[- ]?through/], ['position', /\b(avg\.?|average) position|\bpositions?\b|\branking position/], ['impressions', /impressions?/], ['clicks', /\bclicks?\b/],
    ['conv_rate', /conversion rate/], ['key_events', /key events?|\bconversions\b|\bconversion(?! rate)|\bleads?\b|goals? completed/], ['revenue', /revenue|sales|income/], ['sessions', /sessions?|visits?|visitors?|\busers?\b/],
  ];
  function intents(text) {
    const t = ' ' + text.toLowerCase() + ' ';
    if (/^\s*(undo|reset)/.test(t)) return [];
    const out = [];
    WORDS.forEach(([k, re]) => { if (re.test(t)) out.push({ type: 'line', k }); });
    const chq = window.SEOCH && window.SEOCH.isChannelQuery(t);
    if (chq) return out.filter((x) => x.type !== 'line' || MET[x.k].src !== 'ga4').slice(0, 2); // channels.js draws the all-traffic chart
    if (/\btraffic\b/.test(t) && !out.some((x) => x.k === 'clicks' || x.k === 'sessions')) out.push({ type: 'line', k: 'clicks' }, { type: 'line', k: 'sessions' });
    if (/\b(quer(y|ies)|keywords?|search terms?)\b/.test(t)) out.push({ type: 'bar', k: 'query', by: /impression/.test(t) ? 'impressions' : 'clicks' });
    if (/\b(pages?|landing pages?|urls?)\b/.test(t)) out.push({ type: 'bar', k: 'page', by: 'clicks' });
    if (/\bai\b.*\b(mentions?|answers?|visibility|citations?)\b|chatgpt|perplexity|gemini|llm/.test(t)) out.push({ type: 'ai' });
    if (!out.length && /\b(performance|overview|how (are|is) (we|it|the site) doing|report|summary|dashboard)\b/.test(t)) out.push({ type: 'line', k: 'clicks' }, { type: 'line', k: 'sessions' });
    const seen = new Set();
    return out.filter((x) => { const k = x.type + x.k; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 3);
  }
  function aiChart() {
    const p = ctx().p; const runs = ls.get('seoos_mon_runs:' + (p && p.pid), []);
    const ids = [...new Set(runs.map((r) => r.run_id))]; const last = runs.filter((r) => r.run_id === ids[ids.length - 1] && !r.error);
    if (!last.length) return '<div class="vz-msg"><b>AI answer mentions</b><div class="vz-note">No AI monitoring runs yet for this property. Open GEO → “AI answer monitoring” and run your prompts.</div></div>';
    const by = {}; last.forEach((r) => { const o = (by[r.platform] = by[r.platform] || { n: 0, m: 0 }); o.n++; if (r.brand_mentioned) o.m++; });
    return `<div class="vz-msg"><b>Answers mentioning ${esc(p.brand || p.name)}</b><span class="vz-note">Latest run ${esc(new Date(ids[ids.length - 1]).toLocaleString())}</span>${bars(Object.entries(by).map(([k, o]) => ({ l: k, v: o.m / o.n, sub: o.m + '/' + o.n })), (v) => Math.round(v * 100) + '%')}</div>`;
  }
  function chartHtml(it, c) {
    if (it.type === 'ai') return aiChart();
    if (it.type === 'bar') {
      const list = topList(c, it.k, it.by, 8);
      if (!c.gsc) return `<div class="vz-msg"><b>Top ${it.k === 'page' ? 'pages' : 'queries'}</b><div class="vz-note">Search Console isn’t linked for this property.</div></div>`;
      if (!list) return null;
      return `<div class="vz-msg"><b>Top ${it.k === 'page' ? 'landing pages' : 'queries'} by ${it.by}</b><span class="vz-note">Search Console · ${esc(SEO().rangeLabel(c.cur))}</span>${list.length ? bars(list, fmtN) : '<div class="vz-note">No rows in this period.</div>'}</div>`;
    }
    const s = series(c, it.k);
    if (!s) return c[MET[it.k].src] ? null : `<div class="vz-msg"><b>${esc(MET[it.k].label)}</b><div class="vz-note">${MET[it.k].src === 'gsc' ? 'Search Console' : 'GA4'} isn’t linked for this property. Use the Google button at the bottom of the page.</div></div>`;
    return `<div class="vz-msg"><b>${esc(s.M.label)}</b><span class="vz-note">${MET[it.k].src === 'gsc' ? 'Search Console' : 'GA4, Organic Search'} · ${esc(SEO().rangeLabel(c.cur))}</span><div class="vz-big"><b>${esc(s.M.fmt(s.total))}</b>${deltaHtml(s)}</div>${lineSvg(s, { w: 300, h: 170 })}</div>`;
  }
  // data for the period the request ended on is loaded?
  function fresh(c, items) {
    const needG = items.some((x) => x.type === 'bar' || (x.type === 'line' && MET[x.k].src === 'gsc'));
    const needA = items.some((x) => x.type === 'line' && MET[x.k].src === 'ga4');
    if (needG && c.gsc && !(c.gsc.qrange && c.gsc.qrange[0] === c.cur.start && c.gsc.qrange[1] === c.cur.end)) return false;
    if (needA && c.ga4 && !c.ga4.rows.some((r) => r.date >= c.cur.start) && c.ga4.rows.length) return false;
    return true;
  }
  function addChart(text) {
    const items = intents(text); if (!items.length || !ready()) return;
    const S = SEO().S; const msg = { r: 'a', h: '<span class="vz-note">Preparing chart from GA4 / Search Console…</span>' };
    const t0 = Date.now(); let pid = S.pid, pushed = false;
    const tickC = () => {
      if (!ready()) return;
      if (!pushed) { (S.chatLog[S.pid] = S.chatLog[S.pid] || []).push(msg); pid = S.pid; pushed = true; SEO().render(); }
      const c = ctx();
      if (!fresh(c, items) && Date.now() - t0 < 20000) { setTimeout(tickC, 600); return; }
      const parts = items.map((it) => chartHtml(it, c)).filter(Boolean);
      msg.h = parts.length ? parts.join('') : '<span class="vz-note">No GA4 or Search Console data is loaded for this property and period yet.</span>';
      if (S.pid !== pid) { (S.chatLog[S.pid] = S.chatLog[S.pid] || []).push(msg); }
      SEO().render();
      setTimeout(() => { const lg = document.getElementById('so-log'); if (lg) lg.scrollTop = lg.scrollHeight; }, 80);
    };
    setTimeout(tickC, 700); // after the assistant applied the request (date range, property…)
  }
  window.addEventListener('keydown', (e) => {
    const ta = e.target; if (!ta || ta.id !== 'so-chat-in' || e.key !== 'Enter' || e.shiftKey) return;
    const text = ta.value.trim(); if (text) addChart(text);
  }, true);
  window.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-act="chat-send"], [data-act="chat-sugg"]'); if (!b) return;
    const text = b.dataset.act === 'chat-sugg' ? b.dataset.q || '' : ((document.getElementById('so-chat-in') || {}).value || '');
    if (text.trim()) addChart(text.trim());
  }, true);

  let tm = 0;
  new MutationObserver(() => { clearTimeout(tm); tm = setTimeout(placeOverview, 50); }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(() => { const g = document.getElementById('seoos-gate'); if ((!g || g.hidden) && ready()) placeOverview(); }, 1500);
})();
