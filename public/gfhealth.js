/* SEO OS — Search Console health check (added 2026-10-21). Needs gfirst.js (window.SEOGF).
   When the linked Search Console property returns 0 clicks and 0 impressions for the whole period (and the baseline),
   the Search Console tiles would read 0. This shows a warning at the top of every Google panel instead, hides the
   Search Console tile values, and lists the other Search Console properties for the same domain with their real
   impressions so the right one can be linked in one click.
   GA4 check (added 2026-10-21): compares the website of the linked GA4 property's web data stream with the dashboard
   property's domain. On a mismatch it warns and offers the GA4 property whose stream tracks this domain. When only the
   property NAME mentions another domain but the stream matches, it shows a small, dismissible note instead. */
(function () {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ls = { get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } } };
  const fN = (v) => (v == null || isNaN(v) ? '—' : new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(v));
  const lbl = (r) => { const f = (s) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); return f(r.start) + ' – ' + f(r.end); };
  const rootOf = (s) => { let d = String(s || '').trim().toLowerCase(); if (d.startsWith('sc-domain:')) d = d.slice(10); d = d.replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/^www\./, ''); return d || null; };
  const okd = (x) => x && x.ok;
  const tot = (x) => { const t = { clicks: 0, impressions: 0 }; (x.rows || []).forEach((r) => { t.clicks += r.clicks || 0; t.impressions += r.impressions || 0; }); return t; };

  const css = `.gf-warnbox{border-color:color-mix(in srgb,var(--so-warn,#a3620a) 55%,var(--so-line))!important;background:color-mix(in srgb,var(--so-warn,#a3620a) 6%,var(--so-panel,#fff))!important}
.gf-warnbox code{font-size:12px}.gf-warnbox .gf-note b{color:var(--so-fg)}`;
  const st = document.createElement('style'); st.id = 'gfh-css'; st.textContent = css; document.head.appendChild(st);

  // Search Console sites the signed-in account can read (google.js caches them in seoos_gprops)
  const GP = { v: null, loading: false, t: 0, err: null };
  function sites() {
    const cached = ls.get('seoos_gprops', null);
    if (cached && Array.isArray(cached.gsc)) return cached.gsc;
    if (GP.v) return GP.v;
    if (!GP.loading && (!GP.err || Date.now() - GP.t > 60000)) {
      GP.loading = true;
      fetch('/api/google/properties', { credentials: 'same-origin' })
        .then((r) => r.json().then((j) => { if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); GP.v = j.gsc || []; }))
        .catch((e) => { GP.err = e.message; GP.t = Date.now(); })
        .then(() => { GP.loading = false; soon(); });
    }
    return null;
  }
  const ownerFix = (dom) => `Ask the owner of ${esc(dom)} to add your Google account to the domain property <code>sc-domain:${esc(dom)}</code> in Search Console (Settings → Users and permissions), or add and verify it yourself (Add property → Domain → DNS TXT record). Then press Refresh: it will appear here and can be linked in one click.`;

  // returns banner HTML, '' when the linked property has data, or null while loading
  function check(G, c) {
    if (!c || !c.gsc) return '';
    const day = (r) => (r ? G.load({ kind: 'gscr', id: c.gsc, start: r.start, end: r.end, dims: ['date'], rowLimit: 1000 }) : null);
    const a = day(c.cur), b = day(c.cmp);
    if (!okd(a) || (c.cmp && !okd(b))) return null;
    if (tot(a).impressions > 0 || (b && tot(b).impressions > 0)) return '';
    const dom = rootOf(c.domain);
    let org = null;
    if (c.ga4) {
      const ch = G.load({ kind: 'ga4r', id: c.ga4, start: c.cur.start, end: c.cur.end, dims: ['sessionDefaultChannelGroup'], metrics: ['sessions', 'engagedSessions', 'keyEvents', 'totalRevenue', 'newUsers'], limit: 100 });
      if (okd(ch)) { const r = ch.rows.find((x) => x.sessionDefaultChannelGroup === 'Organic Search'); org = r ? r.sessions : 0; }
    }
    const all = sites();
    let list;
    if (!all) list = `<p class="gf-note">Looking for other Search Console properties for ${esc(dom)}…</p>`;
    else {
      const cands = all.filter((x) => x.site !== c.gsc && rootOf(x.site) === dom).slice(0, 6)
        .map((x) => ({ site: x.site, perm: String(x.permission || '').replace(/^site/, ''), r: G.load({ kind: 'gscr', id: x.site, start: c.cur.start, end: c.cur.end, dims: ['date'], rowLimit: 1000 }) }));
      const pending = cands.some((x) => x.r && x.r.loading);
      const withData = cands.filter((x) => okd(x.r) && tot(x.r).impressions > 0).sort((p, q) => tot(q.r).impressions - tot(p.r).impressions);
      const best = withData[0];
      const small = !!(best && org > 0 && tot(best.r).clicks < org * 0.05);
      const rows = cands.map((x) => {
        const t = okd(x.r) ? tot(x.r) : null;
        const st = x.r && x.r.loading ? '…' : x.r && x.r.error ? 'error: ' + x.r.error : null;
        const btn = t && t.impressions > 0 ? `<button class="gf-btn${x === best && !small ? ' pri' : ''}" data-gfh-use="${esc(x.site)}">${x === best && !small ? 'Use this property (recommended)' : 'Use this property'}</button>` : '';
        return `<tr><td><code>${esc(x.site)}</code></td><td>${esc(x.perm)}</td><td>${esc(st || fN(t && t.impressions))}</td><td>${esc(st ? '' : fN(t && t.clicks))}</td><td>${btn}</td></tr>`;
      }).join('');
      list = cands.length
        ? `<div class="gf-scroll"><table class="gf-tbl"><thead><tr><th>Other Search Console property for ${esc(dom)}</th><th>Your access</th><th>Impressions (period)</th><th>Clicks (period)</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` +
          (!pending && !withData.length ? `<p class="gf-note"><b>None of them has data either.</b> ${ownerFix(dom)}</p>` : '') +
          (!pending && small ? `<p class="gf-note"><b>Even the best match is far too small:</b> ${fN(tot(best.r).clicks)} clicks against ${fN(org)} GA4 organic sessions, so it is probably not the property that holds the site's search traffic. ${ownerFix(dom)}</p>` : '')
        : `<p class="gf-note"><b>Your Google account can't see any other Search Console property for ${esc(dom)}.</b> ${ownerFix(dom)}</p>`;
    }
    const why = org > 0 ? ` GA4 records <b>${fN(org)} Organic Search sessions</b> in the same period, so the site does get Google traffic: the zeros come from the linked property, not from the site.` : '';
    return `<div class="gf-card gf-warnbox" id="gf-gsc-health" role="alert"><div class="gf-h"><div><h3>Search Console: no data in the linked property<span class="gf-src">Search Console</span></h3>
      <p>The linked property <code>${esc(c.gsc)}</code> returned 0 clicks and 0 impressions for ${esc(lbl(c.cur))}${c.cmp ? ' and for the baseline ' + esc(lbl(c.cmp)) : ''}.${why} Search Console figures on this page are hidden until a property with data is linked.</p></div></div>${list}</div>`;
  }

  const DOM_RE = /(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}/gi;
  const ga4Fix = (dom) => `Ask whoever administers Google Analytics for ${esc(dom)} to give your Google account Viewer access to its GA4 property (Admin → Property access management). Then press Refresh: it will appear here and can be linked in one click.`;
  function ga4Check(G, c) {
    if (!c || !c.ga4) return '';
    const gp = ls.get('seoos_gprops', null); if (!gp || !Array.isArray(gp.ga4)) return null;
    const dom = rootOf(c.domain); const cur = gp.ga4.find((x) => x.id === c.ga4); if (!cur || !dom) return '';
    const streamDom = cur.uri ? rootOf(cur.uri) : null;
    const nameDoms = [...new Set((String(cur.name || '') + ' ' + String(cur.account || '')).toLowerCase().match(DOM_RE) || [])].map(rootOf);
    const map = ls.get('seoos_gmap', {});
    const shared = Object.keys(map).filter((k) => k !== c.pid && map[k] && map[k].ga4 === c.ga4).map((k) => k.replace(/^g:/, ''));
    const label = `<code>${esc(cur.name)} (${esc(c.ga4.replace('properties/', ''))})</code>`;
    if (streamDom && streamDom === dom) {
      // stream tracks this site: data is right; only flag a misleading name
      const other = nameDoms.filter((d) => d && d !== dom);
      if (!other.length || ls.get('gfh_ga4ok:' + c.pid + ':' + c.ga4, false)) return '';
      return `<div class="gf-card" id="gf-ga4-health" role="status"><div class="gf-h"><div><h3>GA4 property check: data is correct<span class="gf-src">GA4</span></h3>
        <p>The linked GA4 property ${label} is named after ${esc(other.join(', '))}, but its web data stream tracks <b>${esc(cur.uri)}</b>, so the GA4 figures on this page are ${esc(dom)}'s own. To avoid confusion, rename the property in Google Analytics (Admin → Property details).</p></div>
        <button class="gf-btn" data-gfh-ok="${esc(c.ga4)}">Got it, hide this</button></div></div>`;
    }
    let verdict;
    if (streamDom) verdict = `Its web data stream tracks <b>${esc(cur.uri)}</b>, not ${esc(dom)}, so the GA4 figures on this page (sessions, conversion rate, events, form fills) belong to <b>${esc(streamDom)}</b>.`;
    else if (nameDoms.length && !nameDoms.includes(dom)) verdict = `The property has no web data stream URL we could read, and its name points to <b>${esc(nameDoms.join(', '))}</b>, so the GA4 figures on this page may belong to another site. Check Admin → Data streams in Google Analytics.`;
    else return '';
    if (shared.length) verdict += ` The same GA4 property is also linked to: ${shared.map((d) => '<b>' + esc(d) + '</b>').join(', ')}.`;
    const cands = gp.ga4.filter((x) => x.id !== c.ga4 && x.uri && rootOf(x.uri) === dom);
    const list = cands.length
      ? `<div class="gf-scroll"><table class="gf-tbl"><thead><tr><th>GA4 property whose stream tracks ${esc(dom)}</th><th>Account</th><th>Stream URL</th><th></th></tr></thead><tbody>${cands.map((x, i) => `<tr><td>${esc(x.name)} <code>(${esc(x.id.replace('properties/', ''))})</code></td><td>${esc(x.account || '')}</td><td>${esc(x.uri)}</td><td><button class="gf-btn${i === 0 ? ' pri' : ''}" data-gfh-ga4="${esc(x.id)}">${i === 0 ? 'Use this property (recommended)' : 'Use this property'}</button></td></tr>`).join('')}</tbody></table></div>`
      : `<p class="gf-note"><b>None of the GA4 properties your Google account can see has a web stream for ${esc(dom)}.</b> ${ga4Fix(dom)}${gp.ga4.length > 80 ? ' (Stream URLs are read for the first 80 properties only.)' : ''}</p>`;
    return `<div class="gf-card gf-warnbox" id="gf-ga4-health" role="alert"><div class="gf-h"><div><h3>GA4: the linked property tracks a different website<span class="gf-src">GA4</span></h3>
      <p>This dashboard property is <b>${esc(dom)}</b>, but it is linked to the GA4 property ${label}. ${verdict}</p></div></div>${list}</div>`;
  }

  function place(sec, id, html, before) {
    const old = document.getElementById(id);
    if (!html) { if (old && html === '') old.remove(); return; }
    const sig = String(html.length) + html.slice(-200);
    if (old && old.parentNode === sec && old.dataset.h === sig && (before ? old.previousSibling === before : sec.firstElementChild === old)) return;
    if (old) old.remove();
    const t = document.createElement('div'); t.innerHTML = html; const n = t.firstElementChild; n.dataset.h = sig;
    sec.insertBefore(n, before ? before.nextSibling : sec.firstChild);
  }

  function apply() {
    const G = window.SEOGF; if (!G || !G.ctx) return;
    const sec = document.getElementById('gf-sec'); if (!sec) return;
    let c = null; try { c = G.ctx(); } catch (e) { return; }
    let html = null; try { html = check(G, c); } catch (e) { html = null; }
    let gh = null; try { gh = ga4Check(G, c); } catch (e) { gh = null; }
    place(sec, 'gf-gsc-health', html, null);
    place(sec, 'gf-ga4-health', gh, document.getElementById('gf-gsc-health'));
    if (!html) return;
    // hide Search Console tile values (they would read 0)
    sec.querySelectorAll('.gf-kp .t').forEach((t) => {
      if (t.dataset.gfh) return; const s = t.querySelector('.s'); if (!s || !/Search Console/.test(s.textContent)) return;
      const b = t.querySelector('b'); if (b) b.textContent = '—'; const d = t.querySelector('.d'); if (d) d.remove();
      s.textContent = 'No data in linked property · Search Console'; t.dataset.gfh = '1';
    });
  }
  let tm = 0; const soon = () => { clearTimeout(tm); tm = setTimeout(apply, 80); };
  new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(apply, 1500);

  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-gfh-use]'); if (!b) return;
    const G = window.SEOGF; const c = G && G.ctx(); if (!c) return;
    const site = b.dataset.gfhUse; b.disabled = true; b.textContent = 'Linking…';
    // seoos_gmap is the mapping google.js uses; it reads it at page load, so save and reload to apply it everywhere
    const m = ls.get('seoos_gmap', {}); m[c.pid] = Object.assign({}, m[c.pid], { gsc: site, auto: false });
    if (ls.set('seoos_gmap', m) && (ls.get('seoos_gmap', {})[c.pid] || {}).gsc === site) setTimeout(() => location.reload(), 150);
    else b.textContent = 'Could not save (browser storage blocked). Use the Google button at the bottom of the page.';
  });
  document.addEventListener('click', (e) => {
    const k = e.target.closest && e.target.closest('[data-gfh-ok]');
    if (k) { const c = window.SEOGF && window.SEOGF.ctx(); if (c) { ls.set('gfh_ga4ok:' + c.pid + ':' + k.dataset.gfhOk, true); const n = document.getElementById('gf-ga4-health'); if (n) n.remove(); } return; }
    const b = e.target.closest && e.target.closest('[data-gfh-ga4]'); if (!b) return;
    const c = window.SEOGF && window.SEOGF.ctx(); if (!c) return;
    const id = b.dataset.gfhGa4; b.disabled = true; b.textContent = 'Linking…';
    const m = ls.get('seoos_gmap', {}); m[c.pid] = Object.assign({}, m[c.pid], { ga4: id, auto: false });
    if (ls.set('seoos_gmap', m) && (ls.get('seoos_gmap', {})[c.pid] || {}).ga4 === id) setTimeout(() => location.reload(), 150);
    else b.textContent = 'Could not save (browser storage blocked). Use the Google button at the bottom of the page.';
  });
})();
