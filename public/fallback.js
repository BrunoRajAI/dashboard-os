/* SEO OS — Google-first fallbacks.
   When Semrush can't load (e.g. its API units are used up), Overview cards that Search Console can answer (top pages,
   gains and losses) are filled from Search Console instead of "Failed to load"; other cards say why Semrush is unavailable.
   KPI cards are handled by primary.js (Search Console keyword counts + one folded "Semrush (secondary)" card). */
(function () {
  'use strict';
  const SEO = () => window.SEO;
  const ready = () => !!(SEO() && SEO().S && SEO().V && SEO().V.kpiCard && SEO().curModel && window.dash);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtInt = (n) => (n == null ? '—' : Math.round(n).toLocaleString('en-US'));
  const F = { cmp: {}, loading: {} };
  const SEM = new Set(['keywords', 'rank_history', 'pages', 'competitors', 'gap', 'refdomains', 'bl_overview', 'bl_history', 'country_ranks', 'questions', 'pt_cur', 'pt_cmp', 'audit_info', 'audit_meta', 'projects', 'campaigns']);

  /* ---------- why Semrush failed ---------- */
  function semReason(m) {
    let msg = '';
    try { [...(m.need || [])].some((id) => { if (!SEM.has(id)) return false; const s = window.dash.data(id); if (s && s.status === 'error' && s.message) { msg = s.message; return true; } return false; }); } catch (e) { /* ignore */ }
    if (/unit/i.test(msg)) return 'Semrush API units are used up. Recharge Semrush, then press Refresh.';
    if (/not configured/i.test(msg)) return 'Semrush is not configured on this site.';
    return msg ? 'Semrush could not load: ' + msg.slice(0, 140) : 'Semrush could not load. Press Refresh to retry.';
  }
  const semFailed = (m) => { try { return [...(m.need || [])].some((id) => SEM.has(id) && window.dash.data(id) && window.dash.data(id).status === 'error'); } catch (e) { return false; } };

  /* ---------- Search Console query-level data for current and comparison periods ---------- */
  const gscImp = (m) => { const p = m.prop; const imp = p && SEO().S.imports[p.pid]; return imp && imp.gsc && imp.gsc.live ? imp.gsc : null; };
  const siteOf = (g) => String(g.name || '').split(' · ').slice(1).join(' · ');
  function cmpRows(m, g) {
    const P = window.dash.params();
    if (!P.cmp_start || !P.cmp_end) return null;
    const site = siteOf(g); const k = site + '|' + P.cmp_start + '|' + P.cmp_end;
    if (F.cmp[k]) return F.cmp[k];
    if (!F.loading[k]) {
      F.loading[k] = true;
      fetch('/api/google/data', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'gscq', id: site, start: P.cmp_start, end: P.cmp_end }) })
        .then((r) => r.json().then((j) => { if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); F.cmp[k] = j.rows || []; }))
        .catch(() => { F.cmp[k] = []; F.cmp[k].failed = true; })
        .finally(() => { F.loading[k] = false; SEO().render(); });
    }
    return null;
  }
  function byQuery(rows) {
    const q = {};
    (rows || []).forEach((r) => { if (!r.query) return; const o = (q[r.query] = q[r.query] || { query: r.query, clicks: 0, imp: 0, pw: 0 }); o.clicks += +r.clicks || 0; o.imp += +r.impressions || 0; o.pw += (+r.position || 0) * (+r.impressions || 0); });
    return Object.values(q).map((o) => Object.assign(o, { pos: o.imp ? o.pw / o.imp : null }));
  }
  /* ---------- non-KPI cards ---------- */
  function table(rows, cols) {
    return `<div style="overflow-x:auto"><table class="so-t" style="width:100%;border-collapse:collapse;font-size:12.5px"><thead><tr>${cols.map((c) => `<th style="text-align:${c.r ? 'right' : 'left'};padding:6px 8px;border-bottom:1px solid var(--so-line);font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--color-fg-muted)">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td style="text-align:${c.r ? 'right' : 'left'};padding:6px 8px;border-bottom:1px solid var(--so-line);${c.wrap ? 'word-break:break-all' : ''}">${c.html ? c.f(r) : esc(c.f ? c.f(r) : r[c.k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  const shortUrl = (u) => String(u || '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') || '/';
  function fixCards() {
    if (!ready()) return;
    const m = SEO().curModel; const g = gscImp(m);
    const okQ = g && g.qrows && g.qrange && g.qrange[0] === m.cur.start && g.qrange[1] === m.cur.end;
    document.querySelectorAll('#so-work .so-fail').forEach((el) => {
      if (el.dataset.fb) return;
      const card = el.closest('.so-card'); const id = card && card.id;
      if (okQ && id === 'ov-pages') {
        const pages = {};
        g.qrows.forEach((r) => { const o = (pages[r.page] = pages[r.page] || { page: r.page, clicks: 0, imp: 0 }); o.clicks += +r.clicks || 0; o.imp += +r.impressions || 0; });
        const list = Object.values(pages).sort((a, b) => b.clicks - a.clicks).slice(0, 10);
        el.outerHTML = `<div data-fb="1"><p class="cap muted">From Search Console (live) because Semrush is unavailable · clicks in ${esc(m.cur.start)} – ${esc(m.cur.end)}</p>${table(list, [{ label: 'Page', f: (r) => shortUrl(r.page), wrap: 1 }, { label: 'Clicks', r: 1, f: (r) => fmtInt(r.clicks) }, { label: 'Impressions', r: 1, f: (r) => fmtInt(r.imp) }, { label: 'CTR', r: 1, f: (r) => (r.imp ? ((r.clicks / r.imp) * 100).toFixed(1) + '%' : '—') }])}</div>`;
        return;
      }
      if (okQ && id === 'ov-movers') {
        const cr = cmpRows(m, g);
        if (!cr) { el.outerHTML = '<div class="so-empty" data-fb="1">Loading Search Console comparison…</div>'; return; }
        const a = {}; byQuery(g.qrows).forEach((o) => (a[o.query] = { query: o.query, cur: o.clicks, prev: 0, pos: o.pos }));
        byQuery(cr).forEach((o) => { const x = (a[o.query] = a[o.query] || { query: o.query, cur: 0, pos: null }); x.prev = o.clicks; x.ppos = o.pos; });
        const all = Object.values(a).map((x) => Object.assign(x, { d: x.cur - (x.prev || 0) }));
        const up = all.filter((x) => x.d > 0).sort((p, q) => q.d - p.d).slice(0, 5), down = all.filter((x) => x.d < 0).sort((p, q) => p.d - q.d).slice(0, 5);
        const cols = [{ label: 'Query', f: (r) => r.query }, { label: 'Clicks', r: 1, f: (r) => fmtInt(r.cur) }, { label: 'Before', r: 1, f: (r) => fmtInt(r.prev) }, { label: 'Change', r: 1, html: 1, f: (r) => `<b class="${r.d > 0 ? 'good' : 'bad'}">${r.d > 0 ? '+' : '−'}${fmtInt(Math.abs(r.d))}</b>` }];
        el.outerHTML = `<div data-fb="1"><p class="cap muted">Search Console clicks by query, ${esc(m.cur.start)} – ${esc(m.cur.end)} vs ${esc(m.cmp ? m.cmp.start + ' – ' + m.cmp.end : 'comparison')} (live; Semrush unavailable)</p><b class="cap">Biggest gains</b>${up.length ? table(up, cols) : '<p class="cap muted">None</p>'}<b class="cap" style="display:block;margin-top:8px">Biggest losses</b>${down.length ? table(down, cols) : '<p class="cap muted">None</p>'}</div>`;
        return;
      }
      if (/Failed to load/.test(el.textContent)) {
        el.dataset.fb = '1';
        el.innerHTML = `<div><b>Semrush unavailable.</b> ${esc(semReason(m))}${g ? ' GA4 and Search Console figures on this page are live.' : ''}</div>`;
      }
    });
  }

  let t = 0;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(fixCards, 40); }).observe(document.documentElement, { childList: true, subtree: true });
  function tick() {
    const gate = document.getElementById('seoos-gate');
    if ((gate && !gate.hidden) || !ready()) return;
    fixCards();
  }
  setInterval(tick, 1500); setTimeout(tick, 450);
})();
