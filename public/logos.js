/* SEO OS — one logo rule for every property (added 2026-10-21).
   The app bundle showed an image only for Site A (a hard-coded logo) and a letter for everything else. This gives
   every property the same treatment: its own site icon (favicon) when the site has one, otherwise a letter tile.
   Icons are fetched once through /api/google/data (kind "favicon", served as data: URLs because the page's CSP blocks
   external images) and cached in this browser for 7 days. */
(function () {
  'use strict';
  const KEY = 'seoos_icons', DAY = 864e5;
  const ls = { get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* quota or private mode */ } } };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const root = (d) => String(d || '').toLowerCase().trim().replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].replace(/^www\./, '');
  let icons = ls.get(KEY, {});
  const fresh = (e) => e && Date.now() - e.t < (e.icon ? 7 * DAY : DAY);

  const st = document.createElement('style'); st.id = 'gfl-css';
  st.textContent = '.so-prop .logo.gfl{padding:0;overflow:hidden;background:#fff;box-shadow:inset 0 0 0 1px var(--so-line,rgba(0,0,0,.08))}.so-prop .logo.gfl img{width:72%;height:72%;object-fit:contain;display:block}';
  document.head.appendChild(st);

  const SEO = () => window.SEO;
  const ready = () => !!(SEO() && SEO().S && SEO().properties && SEO().curModel);
  const props = () => { try { return SEO().properties(SEO().S.custom, SEO().S.overrides) || []; } catch (e) { return []; } };

  let busy = false, retryAt = 0;
  function fetchMissing() {
    if (busy || Date.now() < retryAt || !ready()) return;
    const need = [...new Set(props().map((p) => root(p.domain)).filter(Boolean))].filter((d) => !fresh(icons[d])).slice(0, 40);
    if (!need.length) return;
    busy = true;
    fetch('/api/google/data', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'favicon', domains: need }) })
      .then((r) => r.json().then((j) => { if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j; }))
      .then((j) => { const now = Date.now(); (j.rows || []).forEach((x) => { icons[x.domain] = { icon: x.icon || null, t: now }; }); ls.set(KEY, icons); patch(true); })
      .catch(() => { retryAt = Date.now() + 5 * 60e3; }) // e.g. Google not connected yet: keep letters, try again later
      .then(() => { busy = false; });
  }

  // render one logo slot: favicon if known, else the letter tile (also replaces the old hard-coded Site A image)
  function fix(el, p) {
    if (!el || !p) return;
    const d = root(p.domain), e = icons[d], icon = e && e.icon;
    const sig = d + '|' + (icon ? icon.length : 0);
    if (el.dataset.gfl === sig) return;
    const n = document.createElement('span');
    n.className = 'logo' + (icon ? ' gfl' : '');
    n.dataset.gfl = sig;
    if (icon) n.innerHTML = `<img alt="" src="${esc(icon)}">`;
    else n.textContent = String(p.name || d || '?').slice(0, 1).toUpperCase();
    el.replaceWith(n);
  }
  function patch() {
    if (!ready()) return;
    const all = props();
    const btn = document.getElementById('so-prop-btn');
    if (btn) fix(btn.querySelector('.logo'), SEO().curModel.prop);
    document.querySelectorAll('[data-act="prop-pick"][data-pid]').forEach((b) => fix(b.querySelector('.logo'), all.find((x) => x.pid === b.dataset.pid)));
  }
  let tm = 0;
  new MutationObserver(() => { clearTimeout(tm); tm = setTimeout(patch, 30); }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(() => { fetchMissing(); patch(); }, 2000);
})();
