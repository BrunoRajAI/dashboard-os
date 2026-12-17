/* SEO OS — Google-first metrics, property names and goal picker.
   1) When Semrush has no value, "Ranking keywords", "Keywords in top 10/3" are computed from Search Console queries
      (current and comparison period), and labelled as such.
   2) Semrush-only KPI cards that failed or don't apply are folded into one "Semrush (secondary)" card with the reason.
   3) Properties that come from GA4/Search Console are named from their domain and never shown as "added by you".
   4) The goal chip is a picker (the assistant can also change it: "focus on organic leads"). */
(function () {
  'use strict';
  const SEO = () => window.SEO;
  const ready = () => !!(SEO() && SEO().S && SEO().DEF && SEO().curModel && SEO().properties && window.dash && SEO().act);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const css = `
#so-prop-pop .g-propnote{display:none}
#k-semrush-off .so-fail-reason{font-size:12.5px;line-height:1.5;color:var(--color-fg-muted)}
#k-semrush-off ul{margin:6px 0 0;padding-left:16px;font-size:12px;color:var(--color-fg-muted)}
.so-chip.goal{cursor:pointer;position:relative}
.so-chip.goal::after{content:" ▾";opacity:.6}
#goal-pop{position:fixed;z-index:200;background:var(--cds-surface-popover,var(--color-panel));border:1px solid var(--so-line,var(--color-border-line));border-radius:12px;box-shadow:var(--cds-shadow-popover);padding:6px;min-width:240px}
#goal-pop button{display:block;width:100%;text-align:left;padding:8px 10px;border:0;background:none;border-radius:8px;font:13px var(--font-anthropic-sans);color:inherit;cursor:pointer}
#goal-pop button:hover,#goal-pop button[aria-checked="true"]{background:var(--so-soft,rgba(0,0,0,.05))}
#goal-pop small{display:block;color:var(--color-fg-muted);font-size:11px;margin-top:2px}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const ls = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };

  /* ---------- 1) Search Console keyword counts ---------- */
  const cache = new Map();
  function siteFor(m) {
    const pid = m.prop && m.prop.pid; if (!pid) return null;
    const map = ls('seoos_gmap') || {};
    if (map[pid] && map[pid].gsc) return map[pid].gsc;
    const imp = SEO().S.imports[pid];
    if (imp && imp.gsc && imp.gsc.live && /^Search Console API · /.test(imp.gsc.name)) return imp.gsc.name.replace(/^Search Console API · /, '');
    return m.prop.gsc || null;
  }
  function queries(site, r) {
    if (!site || !r) return null;
    const k = site + '|' + r.start + '|' + r.end;
    const c = cache.get(k);
    if (c) return c.rows ? c : null;
    cache.set(k, { loading: true });
    fetch('/api/google/data', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'gscqq', id: site, start: r.start, end: r.end }) })
      .then((x) => x.json().then((j) => ({ ok: x.ok, j })))
      .then(({ ok, j }) => { cache.set(k, ok ? { rows: j.rows || [], cut: j.cut } : { error: j.error || 'failed' }); SEO().render(); })
      .catch((e) => cache.set(k, { error: e.message }));
    return null;
  }
  const FALL = {
    org_keywords: { label: 'Ranking queries (GSC)', f: (rows) => rows.length, def: 'Search queries with at least one impression in Google Search (Search Console). Anonymized queries are excluded.' },
    top10: { label: 'Queries in top 10 (GSC)', f: (rows) => rows.filter((r) => r.position <= 10).length, def: 'Queries whose impression-weighted average position was 10 or better (Search Console).' },
    top3: { label: 'Queries in top 3 (GSC)', f: (rows) => rows.filter((r) => r.position <= 3).length, def: 'Queries whose impression-weighted average position was 3 or better (Search Console).' },
  };
  function patchDefs() {
    const DEF = SEO().DEF;
    Object.keys(FALL).forEach((key) => {
      const d = DEF[key]; if (!d || d._gsc) return;
      const orig = d.get, o = { label: d.label, type: d.type, def: d.def, calc: d.calc, limits: d.limits };
      d.get = function (m) {
        let g = null; try { g = orig.call(this, m); } catch (e) { g = null; }
        if (g && g.value != null) { Object.assign(d, o); return g; }
        const site = siteFor(m);
        const cur = queries(site, m.cur), cmp = m.cmp ? queries(site, m.cmp) : null;
        if (!cur) { Object.assign(d, o); return g; }
        Object.assign(d, { label: FALL[key].label, type: 'imp', def: FALL[key].def, calc: 'Count of Search Console queries for the period (query dimension, web search, up to 25,000 per period).', limits: ['Search Console omits anonymized (rare) queries.', 'Semrush keyword estimates are unavailable for this property right now, so first-party data is used.'] });
        return { value: FALL[key].f(cur.rows), cmp: cmp ? FALL[key].f(cmp.rows) : null, curLabel: SEO().rangeLabel(m.cur), cmpLabel: m.cmp ? SEO().rangeLabel(m.cmp) : null, extraNote: 'Search Console' + (cur.cut ? ' · first 25,000 queries' : ''), gran: 'daily' };
      };
      d._gsc = true;
    });
  }

  /* ---------- 2) fold Semrush-only cards that have no value ---------- */
  function foldSemrush() {
    const grid = document.querySelector('#so-work .so-grid.k'); if (!grid) return;
    const m = SEO().curModel; if (!m) return;
    const DEF = SEO().DEF;
    const off = [];
    grid.querySelectorAll('.so-kpi.empty').forEach((el) => {
      const key = (el.id || '').replace(/^k-/, ''); const d = DEF[key];
      if (!d || d.type === 'imp' || d.firstParty) return;
      const failed = !!el.querySelector('.so-fail');
      const na = !failed && /No Semrush project|No tracking campaign/.test(el.textContent);
      if (!failed && !na) return;
      const msg = failed ? ((d.src || []).map((id) => { const s = m.get(id); return s && s.status === 'error' ? s.message : null; }).filter(Boolean)[0] || 'request failed') : el.querySelector('.per') ? el.querySelector('.per').textContent : 'not available';
      off.push({ label: d.label, msg });
      el.style.display = 'none';
    });
    let card = document.getElementById('k-semrush-off');
    if (!off.length) { if (card) card.remove(); return; }
    const reasons = {}; off.forEach((o) => (reasons[o.msg] = (reasons[o.msg] || []).concat(o.label)));
    const html = `<div class="lbl"><span>Semrush metrics (secondary)</span></div><div class="val" style="font-size:22px">${off.length} unavailable</div>
      <div class="so-fail-reason">${Object.entries(reasons).map(([r, ls2]) => `<b>${esc(/units|balance/i.test(r) ? 'Semrush API units balance is zero' : r)}</b><ul>${ls2.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`).join('')}
      ${Object.keys(reasons).some((r) => /units|balance/i.test(r)) ? '<div style="margin-top:6px">Recharge Semrush API units, then press Refresh. GA4 and Search Console cards above are unaffected.</div>' : ''}</div>
      <div class="so-badges"><span class="so-badge">Semrush</span></div>`;
    if (!card) { card = document.createElement('div'); card.className = 'so-card so-kpi'; card.id = 'k-semrush-off'; grid.appendChild(card); }
    if (card.dataset.h !== html) { card.innerHTML = html; card.dataset.h = html; }
    if (card !== grid.lastElementChild) grid.appendChild(card);
  }

  /* ---------- 3) property names ---------- */
  function patchProps() {
    const X = SEO();
    if (X.properties._primTop) return; // stay the outermost wrapper so names are fixed after every source is merged
    const orig = X.properties;
    const fn = function () {
      const out = orig.apply(this, arguments);
      out.forEach((p) => {
        if ((p.gsc || p.ga4) && p.origin === 'custom') { p.origin = 'google'; p.name = p.domain.charAt(0).toUpperCase() + p.domain.slice(1); }
      });
      return out;
    };
    fn._g = orig._g; fn._src = orig._src; fn._primTop = true;
    X.properties = fn;
  }
  function fixMenuLabels() {
    document.querySelectorAll('#so-prop-pop [data-act="prop-pick"] small').forEach((sm) => { if (/· added by you$/.test(sm.textContent) && /GA4|Search Console/.test(sm.textContent)) sm.textContent = sm.textContent.replace(/ · added by you$/, ''); });
    const btn = document.getElementById('so-prop-btn');
    if (btn && ready()) { const p = SEO().curModel.prop; const b = btn.querySelector('b'); if (p && b && b.textContent !== p.name && p.origin === 'google') b.textContent = p.name; }
  }

  /* ---------- 4) goal picker ---------- */
  function closeGoal() { const p = document.getElementById('goal-pop'); if (p) p.remove(); }
  document.addEventListener('click', (e) => {
    const chip = e.target.closest && e.target.closest('.so-chip.goal');
    const pop = document.getElementById('goal-pop');
    if (pop && pop.contains(e.target)) {
      const b = e.target.closest('button[data-goal]'); if (!b) return;
      const r = SEO().act.set_goal(b.dataset.goal); closeGoal(); SEO().render(); if (r && r.msg) SEO().toast(SEO().GOALS[b.dataset.goal].label);
      return;
    }
    closeGoal();
    if (!chip || !ready()) return;
    e.preventDefault(); e.stopPropagation();
    const G = SEO().GOALS, cur = SEO().S.goal;
    const el = document.createElement('div'); el.id = 'goal-pop'; el.setAttribute('role', 'menu');
    el.innerHTML = `<div class="cap muted" style="padding:4px 10px 6px">Goal — reorders KPIs, summaries and actions</div>` + Object.entries(G).map(([k, g]) => `<button role="menuitemradio" aria-checked="${k === cur}" data-goal="${esc(k)}">${k === cur ? '✓ ' : ''}${esc(g.label)}</button>`).join('') + '<div class="cap muted" style="padding:6px 10px 2px">Tip: you can also ask the assistant, e.g. “focus on organic leads”.</div>';
    document.body.appendChild(el);
    const r = chip.getBoundingClientRect();
    el.style.top = Math.min(window.innerHeight - el.offsetHeight - 8, r.bottom + 6) + 'px';
    el.style.left = Math.max(8, Math.min(window.innerWidth - el.offsetWidth - 8, r.right - el.offsetWidth)) + 'px';
    const first = el.querySelector('button[aria-checked="true"]') || el.querySelector('button'); if (first) first.focus();
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeGoal(); });
  function decorateGoal() { const c = document.querySelector('.so-chip.goal'); if (c && !c.dataset.g) { c.setAttribute('role', 'button'); c.setAttribute('tabindex', '0'); c.title = 'Change goal'; c.dataset.g = '1'; c.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); c.click(); } }); } }

  let t = 0;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => { if (!ready()) return; foldSemrush(); fixMenuLabels(); decorateGoal(); }, 40); }).observe(document.documentElement, { childList: true, subtree: true });
  function tick() {
    const gate = document.getElementById('seoos-gate');
    if ((gate && !gate.hidden) || !ready()) return;
    patchDefs(); patchProps(); foldSemrush(); fixMenuLabels(); decorateGoal();
  }
  setInterval(tick, 1500); setTimeout(tick, 400);
})();
