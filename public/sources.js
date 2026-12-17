/* SEO OS — data source priority.
   GA4 and Search Console are the primary sources; Semrush is secondary.
   - Property list: built from the signed-in Google account's Search Console sites and GA4 properties first,
     then Semrush projects. Each entry lists its sources. The menu shows what was loaded from Google (or the error).
   - Refresh: reloads GA4 + Search Console (via google.js) and retries Semrush; the message says so. */
(function () {
  'use strict';
  const SEO = () => window.SEO;
  const ready = () => !!(SEO() && SEO().S && SEO().properties && window.dash);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const S2 = { status: null, list: null, err: null, loading: false, at: null };
  const read = () => { try { return JSON.parse(localStorage.getItem('seoos_gprops') || 'null'); } catch (e) { return null; } };
  const write = (v) => { try { localStorage.setItem('seoos_gprops', JSON.stringify(v)); } catch (e) { /* ignore */ } };
  const rootOf = (s) => {
    let d = String(s || '').trim().toLowerCase();
    if (d.startsWith('sc-domain:')) d = d.slice(10);
    d = d.replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/^www\./, '');
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d) ? d : null;
  };

  async function loadGoogle(force) {
    if (S2.loading) return;
    S2.loading = true; S2.err = null; rerenderMenu();
    try {
      const st = await fetch('/api/google/status', { credentials: 'same-origin' }).then((r) => r.json());
      S2.status = st;
      if (!st.connected) { S2.list = read(); return; }
      const cached = read();
      if (cached && !force && (cached.gsc || []).length + (cached.ga4 || []).length > 0 && S2.list) return;
      const r = await fetch('/api/google/properties', { credentials: 'same-origin' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      S2.list = { ga4: j.ga4 || [], gsc: j.gsc || [], errors: j.errors || {} };
      write({ ga4: S2.list.ga4, gsc: S2.list.gsc });
      S2.at = new Date();
    } catch (e) { S2.err = e.message; S2.list = read(); } finally { S2.loading = false; if (ready()) SEO().render(); rerenderMenu(); }
  }

  function googleEntries() {
    const src = S2.list || read();
    if (!src) return [];
    const by = {};
    (src.gsc || []).forEach((s) => { const d = rootOf(s.site); if (!d) return; const o = (by[d] = by[d] || { domain: d }); if (!o.gsc || String(s.site).startsWith('sc-domain:')) o.gsc = s.site; });
    (src.ga4 || []).forEach((g) => { const d = rootOf(g.uri) || rootOf(g.name); if (!d) return; const o = (by[d] = by[d] || { domain: d }); if (!o.ga4) { o.ga4 = g.id; o.ga4Name = g.name; } });
    return Object.values(by);
  }
  // display name: the GA4 property name without "GA4"/domain noise, else the domain
  function niceName(g) {
    const n = String(g.ga4Name || '').replace(/[-–—|:]*\s*\bGA-?4\b.*$/i, '').replace(/\s*\((?:web|website)\)\s*$/i, '').trim();
    const base = n && n.length <= 40 && !/^properties\//.test(n) ? n : g.domain;
    return base.charAt(0).toUpperCase() + base.slice(1);
  }
  function patchProperties() {
    const X = SEO();
    if (!X.properties || X.properties._src) return;
    const orig = X.properties;
    X.properties = function (custom, overrides) {
      const out = orig.apply(this, arguments);
      googleEntries().forEach((g) => {
        const e = out.find((p) => p.domain === g.domain);
        if (e) {
          if (!e.gsc && g.gsc) e.gsc = g.gsc; if (!e.ga4 && g.ga4) e.ga4 = g.ga4;
          // a property added by hand that GA4 / Search Console also know is taken over by Google (name and source)
          if (e.origin === 'custom') { const o = overrides && overrides[e.pid]; e.origin = 'google'; if (!(o && o.name)) e.name = niceName(g); }
          return;
        }
        const p = { pid: 'g:' + g.domain, name: niceName(g), domain: g.domain, canonical: null, brand: g.domain.split('.')[0], aliases: [g.domain.split('.')[0], g.domain], project_id: null, campaign_id: null, database: 'us', device: 'desktop', language: null, timezone: null, competitors: [], seed: null, logo: null, ga4: g.ga4 || null, gsc: g.gsc || null, origin: 'google' };
        const o = overrides && overrides[p.pid];
        out.push(o ? Object.assign(p, o) : p);
      });
      // primary sources first: properties with GA4/Search Console, then Semrush-only ones
      const rank = (p) => (p.gsc || p.ga4 ? 0 : 1);
      return out.map((p, i) => [p, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]);
    };
    X.properties._src = true;
  }

  function rerenderMenu() {
    const pop = document.getElementById('so-prop-pop');
    if (!pop || !ready()) return;
    const props = SEO().properties(SEO().S.custom, SEO().S.overrides);
    pop.querySelectorAll('[data-act="prop-pick"]').forEach((b) => {
      const p = props.find((x) => x.pid === b.dataset.pid); const sm = b.querySelector('small'); if (!p || !sm) return;
      const tags = [p.ga4 ? 'GA4' : null, p.gsc ? 'Search Console' : null, p.project_id ? 'Semrush' : null].filter(Boolean);
      const txt = p.domain + ' · ' + (tags.join(' + ') || 'no data source linked') + (p.origin === 'custom' ? ' · added by you' : '');
      if (sm.textContent !== txt) sm.textContent = txt;
      b.dataset.gfix = '1';
    });
    let box = pop.querySelector('.src-note');
    if (!box) { box = document.createElement('div'); box.className = 'src-note cap'; box.style.cssText = 'margin-top:8px;padding:8px 10px;border:1px solid var(--so-line,var(--color-border-line));border-radius:10px;line-height:1.45'; const list = pop.querySelector('.list'); (list ? list.nextSibling : null) ? list.parentNode.insertBefore(box, list.nextSibling) : pop.appendChild(box); }
    const st = S2.status, src = S2.list || read();
    let html;
    if (S2.loading) html = 'Loading your GA4 properties and Search Console sites from Google…';
    else if (!st) html = 'Checking the Google connection…';
    else if (!st.configured) html = 'Google sign-in is not set up on this site, so only Semrush projects are listed.';
    else if (!st.connected) html = '<b>Primary sources not connected.</b> Connect Google to list your GA4 properties and Search Console sites here. <button class="btn" data-src="connect" style="margin-top:6px">Connect Google</button>';
    else if (S2.err) html = `<span style="color:var(--color-bad)">Could not load properties from Google: ${esc(S2.err)}</span> <button class="btn" data-src="reload" style="margin-top:6px">Try again</button>`;
    else {
      const n1 = (src && src.gsc || []).length, n2 = (src && src.ga4 || []).length;
      const errs = src && src.errors ? Object.entries(src.errors).map(([k, v]) => k.toUpperCase() + ': ' + v) : [];
      html = `<b>Primary sources (Google, ${esc(st.email || '')}):</b> ${n1} Search Console site${n1 === 1 ? '' : 's'} · ${n2} GA4 propert${n2 === 1 ? 'y' : 'ies'}. Semrush adds rankings, backlinks and audits as a secondary source.` +
        (errs.length ? `<br><span style="color:var(--color-bad)">${esc(errs.join(' · '))}</span>` : '') +
        (n1 + n2 === 0 ? '<br>This Google account has no GA4 or Search Console access. Use “Use another Google account” in the Google panel.' : '') +
        ` <button class="btn" data-src="reload" style="margin-top:6px">Reload from Google</button>`;
    }
    if (box.dataset.h !== html) { box.innerHTML = html; box.dataset.h = html; }
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-src="connect"], [data-src="reload"]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    if (b.dataset.src === 'connect') location.href = '/api/google/login';
    if (b.dataset.src === 'reload') loadGoogle(true);
  }, true);

  // Refresh: google.js already reloads GA4 + Search Console and retries Semrush; make the message say that.
  function patchToast() {
    const X = SEO();
    if (!X.toast || X.toast._src) return;
    const orig = X.toast;
    X.toast = function (msg) {
      if (msg === 'Refreshing from Semrush') {
        const g = S2.status && S2.status.connected;
        if (g) loadGoogle(true);
        return orig.call(this, g ? 'Refreshing GA4 and Search Console (primary) and Semrush (secondary)…' : 'Refreshing Semrush. Connect Google to refresh GA4 and Search Console too.');
      }
      return orig.apply(this, arguments);
    };
    X.toast._src = true;
    const btn = document.querySelector('[data-act="refresh"]'); if (btn) btn.title = 'Reload GA4, Search Console and Semrush data for this view';
  }

  /* ---------- when Semrush is unavailable ---------- */
  const semErr = (ids) => {
    for (const id of ids) { try { const s = window.dash.data(id); if (s && s.status === 'error') return s.message || 'request failed'; } catch (e) { /* ignore */ } }
    return null;
  };
  const friendly = (msg) => (/units?\s*balance\s*is\s*zero|no_api_units/i.test(msg) ? 'Semrush API units balance is zero' : 'Semrush error: ' + String(msg).slice(0, 120));
  // Keyword counts from Search Console when Semrush cannot answer (current period only)
  const GSC_FALLBACK = {
    org_keywords: { f: () => true, what: 'Search Console queries with impressions' },
    top10: { f: (r) => r.position <= 10, what: 'Search Console queries at avg. position ≤ 10' },
    top3: { f: (r) => r.position <= 3, what: 'Search Console queries at avg. position ≤ 3' },
  };
  function patchKpis() {
    const X = SEO(); if (!X.DEF) return;
    Object.keys(GSC_FALLBACK).forEach((k) => {
      const d = X.DEF[k]; if (!d || d.get._src) return;
      const orig = d.get;
      d.get = function (m) {
        let g = null; try { g = orig.apply(this, arguments); } catch (e) { g = null; }
        if (g && g.value != null) return g;
        const err = semErr(d.src || []);
        const im = m && m.imp && m.imp('gsc');
        if (!err || !im || !im.live || !im.qrows || !im.qrange || im.qrange[0] !== m.cur.start || im.qrange[1] !== m.cur.end) return g;
        const qs = {}; im.qrows.filter((r) => r.query).forEach((r) => { const o = (qs[r.query] = qs[r.query] || { imp: 0, pw: 0 }); o.imp += +r.impressions || 0; o.pw += (+r.position || 0) * (+r.impressions || 0); });
        const list = Object.values(qs).map((o) => ({ position: o.imp ? o.pw / o.imp : 99 }));
        const value = list.filter(GSC_FALLBACK[k].f).length;
        return { value, cmp: null, curLabel: SEO().rangeLabel(m.cur), cmpLabel: null, reason: 'Search Console query rows load for the selected period only', extraNote: GSC_FALLBACK[k].what + (im.qcut ? ' (top 5,000 rows)' : '') + ' · ' + friendly(err).replace('Semrush API units balance is zero', 'Semrush unavailable') };
      };
      d.get._src = true;
    });
  }
  // "Failed to load" → the actual reason, plus a way to hide Semrush-only cards
  function fixFailures() {
    if (!ready()) return;
    document.querySelectorAll('#so-app .so-fail').forEach((el) => {
      if (el.dataset.src) return;
      const card = el.closest('[data-card]'); if (!card) return;
      const ids = String(card.getAttribute('data-source') || '').split(/\s+/).filter(Boolean);
      const err = semErr(ids); if (!err) return;
      el.dataset.src = '1';
      el.innerHTML = `<span>${esc(friendly(err))}.</span> <span class="muted">GA4 and Search Console cards are unaffected.</span> <button class="xbtn" data-act="hide" data-id="${esc(card.getAttribute('data-card'))}" title="Hide this Semrush card">Hide</button>`;
      el.style.textAlign = 'center'; el.style.fontSize = '12px'; el.style.lineHeight = '1.45';
    });
  }

  let t = 0;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => { rerenderMenu(); fixFailures(); }, 30); }).observe(document.documentElement, { childList: true, subtree: true });
  let started = false;
  async function tick() {
    const gate = document.getElementById('seoos-gate');
    if (gate && !gate.hidden) return;
    if (!ready()) return;
    patchProperties(); patchToast(); fixFailures(); // keyword fallback lives in primary.js (adds the comparison period)
    if (!started) { started = true; await loadGoogle(false); }
    rerenderMenu();
  }
  setInterval(tick, 1500); setTimeout(tick, 350);
})();
