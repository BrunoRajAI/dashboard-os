/* SEO OS — Google sign-in + live GA4 / Search Console.
   Adds "Continue with Google" to the sign-in screen and a Google pill to the dashboard. Data is read by this
   site's server with the signed-in person's own Google access and handed to the dashboard's first-party slots
   (the same ones a CSV import fills), so every GA4/GSC card, KPI, explanation and export uses real data. */
(function () {
  'use strict';
  const GLOGO = '<svg class="g-logo" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
  const css = `
#seoos-bar{position:fixed;left:50%;transform:translateX(-50%);bottom:10px;z-index:90;display:flex;gap:8px;align-items:center;font:12px var(--font-anthropic-sans)}
#seoos-bar #seoos-logout{position:static;transform:none}
.g-pill{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--color-border-line);background:var(--color-panel);color:var(--color-fg);border-radius:999px;padding:5px 11px 5px 8px;cursor:pointer;font:inherit;text-decoration:none;box-shadow:0 1px 2px rgba(0,0,0,.05);transition:transform .15s ease,box-shadow .15s ease}
.g-pill:hover{transform:translateY(-1px);box-shadow:0 4px 12px rgba(0,0,0,.08)}
.g-pill .dot{width:7px;height:7px;border-radius:50%;background:var(--color-fg-muted)}.g-pill .dot.ok{background:var(--color-ok)}.g-pill .dot.warn{background:var(--color-warn)}.g-pill .dot.bad{background:var(--color-bad)}
.g-pill.busy .dot{animation:gpulse 1s ease-in-out infinite}@keyframes gpulse{50%{opacity:.25}}
.g-logo{width:16px;height:16px;flex:none}
#seoos-gate .g-or{display:flex;align-items:center;gap:10px;margin:16px 0 12px;color:var(--color-fg-muted);font-size:12px}
#seoos-gate .g-or::before,#seoos-gate .g-or::after{content:"";flex:1;height:1px;background:var(--color-border-line)}
.g-btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;box-sizing:border-box;padding:10px;border:1px solid var(--color-border-line);border-radius:10px;background:var(--color-panel);color:var(--color-fg);font:500 14px var(--font-anthropic-sans);text-decoration:none;cursor:pointer;transition:background .15s ease}
.g-btn:hover{background:var(--color-bg)}.g-btn .g-logo{width:18px;height:18px}
.g-btn[aria-disabled="true"]{opacity:.55;cursor:not-allowed}
#seoos-gate .g-note{margin:8px 0 0;font-size:12px;color:var(--color-fg-muted);line-height:1.45}
#g-panel{position:fixed;inset:0;z-index:1001;display:grid;place-items:center;background:color-mix(in srgb,var(--color-bg) 70%,transparent);backdrop-filter:blur(4px);padding:16px}
#g-panel .gp{width:min(520px,100%);max-height:calc(100vh - 32px);overflow:auto;background:var(--color-panel);border:1px solid var(--color-border-line);border-radius:16px;padding:22px;box-shadow:var(--cds-shadow-popover);animation:gin .2s var(--cds-ease-out)}
@keyframes gin{from{opacity:0;transform:translateY(6px) scale(.98)}}
@media (prefers-reduced-motion:reduce){#g-panel .gp,.g-pill{animation:none;transition:none}}
.so[data-motion="off"] ~ #g-panel .gp{animation:none}
#g-panel h2{display:flex;align-items:center;gap:8px;margin:0 0 4px;font:400 22px var(--font-anthropic-serif)}
#g-panel p{margin:6px 0;color:var(--color-fg-muted);font-size:13px;line-height:1.5}
#g-panel label{display:block;margin:14px 0 4px;font-size:12.5px;font-weight:600}
#g-panel select{width:100%;padding:9px 10px;border:1px solid var(--color-border-line);border-radius:10px;background:var(--color-bg);color:var(--color-fg);font:inherit;font-size:13.5px}
#g-panel .row{display:flex;gap:8px;flex-wrap:wrap;margin-top:18px}
#g-panel button{padding:9px 14px;border-radius:10px;border:1px solid var(--color-border-line);background:var(--color-panel);color:var(--color-fg);font:600 13px var(--font-anthropic-sans);cursor:pointer}
#g-panel button.pri{background:var(--color-fg);color:var(--color-bg);border-color:var(--color-fg)}
#g-panel button:disabled{opacity:.5;cursor:default}
#g-panel .st{margin-top:14px;font-size:12.5px;border:1px solid var(--color-border-line);border-radius:10px;padding:10px 12px;background:var(--color-bg)}
#g-panel .st div{margin:2px 0}#g-panel .ok{color:var(--color-ok)}#g-panel .bad{color:var(--color-bad)}#g-panel .warn{color:var(--color-warn)}
#g-panel code{font-size:12px}
#g-toast{position:fixed;left:50%;transform:translateX(-50%);bottom:52px;z-index:1002;max-width:min(560px,calc(100vw - 32px));background:var(--color-fg);color:var(--color-bg);border-radius:10px;padding:10px 14px;font:13px/1.45 var(--font-anthropic-sans);box-shadow:var(--cds-shadow-popover)}
@media (max-width:560px){#seoos-bar{bottom:6px}.g-pill .lbl{max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const G = { status: null, props: null, propsErr: null, sync: {}, key: null, busy: false, open: false };
  let mapStore = {};
  try { mapStore = JSON.parse(localStorage.getItem('seoos_gmap') || '{}') || {}; } catch (e) { mapStore = {}; }
  const saveMap = () => { try { localStorage.setItem('seoos_gmap', JSON.stringify(mapStore)); } catch (e) { /* private mode */ } };

  const ERR = {
    not_configured: 'Google sign-in is not set up yet: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel → Settings → Environment Variables, then redeploy.',
    access_denied: 'Google sign-in was cancelled.',
    state_mismatch: 'The Google sign-in expired or came from another tab. Please try again.',
    token_exchange_failed: 'Google rejected the sign-in (check the OAuth client ID, secret and redirect URI). Please try again.',
    email_unverified: 'That Google account has no verified email address.',
    account_not_allowed: 'This Google account is not on the allow-list for SEO OS. Sign in with the dashboard password first, then use “Connect Google”.',
    no_refresh_token: 'Google did not grant offline access. Remove “SEO OS” at myaccount.google.com/permissions and connect again.',
  };
  function toast(msg, ms) {
    let t = document.getElementById('g-toast');
    if (!t) { t = document.createElement('div'); t.id = 'g-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg; t.hidden = false; clearTimeout(t._t); t._t = setTimeout(() => (t.hidden = true), ms || 5000);
  }
  // result of the Google redirect
  const qs = new URLSearchParams(location.search);
  let pendingMsg = null;
  if (qs.get('google') === 'connected') pendingMsg = { ok: true, text: 'Google connected. Choose the GA4 property and Search Console site for this dashboard property.' };
  else if (qs.get('google_error')) pendingMsg = { ok: false, text: ERR[qs.get('google_error')] || 'Google sign-in failed (' + qs.get('google_error') + ').' };
  if (pendingMsg) history.replaceState(null, '', location.pathname);

  const gate = () => document.getElementById('seoos-gate');
  const gateOpen = () => { const g = gate(); return g && !g.hidden; };

  async function api(path, body) {
    const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) } : { credentials: 'same-origin' });
    let j = null; try { j = await r.json(); } catch (e) { /* ignore */ }
    if (!r.ok) { const e = new Error((j && j.error) || 'Request failed (' + r.status + ')'); e.status = r.status; e.code = j && j.code; throw e; }
    return j;
  }
  async function loadStatus() {
    try { G.status = await api('/api/google/status'); } catch (e) { G.status = { configured: false, error: e.message }; }
    renderGate(); renderBar();
    return G.status;
  }

  /* ---------- sign-in screen ---------- */
  function renderGate() {
    const g = gate(); if (!g) return;
    const box = g.querySelector('.box'); if (!box) return;
    let w = box.querySelector('.g-wrap');
    if (!w) { w = document.createElement('div'); w.className = 'g-wrap'; box.appendChild(w); }
    const conf = G.status && G.status.configured;
    w.innerHTML = `<div class="g-or">or</div><a class="g-btn" href="/api/google/login" ${conf ? '' : 'aria-disabled="true"'}>${GLOGO}<span>Continue with Google</span></a>
      <p class="g-note">${conf ? 'Signs you in and connects your own Google Analytics 4 and Search Console data (read-only).' : 'Google sign-in is not configured on this site yet.'}</p>`;
    w.querySelector('.g-btn').addEventListener('click', (e) => { if (!conf) { e.preventDefault(); const m = g.querySelector('.msg'); if (m) m.textContent = ERR.not_configured; } });
    if (pendingMsg && !pendingMsg.ok) { const m = g.querySelector('.msg'); if (m) m.textContent = pendingMsg.text; }
  }

  /* ---------- dashboard pill ---------- */
  function bar() {
    let b = document.getElementById('seoos-bar');
    if (!b) {
      b = document.createElement('div'); b.id = 'seoos-bar'; document.body.appendChild(b);
      const lo = document.getElementById('seoos-logout'); if (lo) b.appendChild(lo);
      b.insertAdjacentHTML('afterbegin', '<button type="button" class="g-pill" id="g-pill"></button>');
      b.querySelector('#g-pill').addEventListener('click', () => { const s = G.status; if (s && s.configured && !s.connected) location.href = '/api/google/login'; else openPanel(); });
    }
    return b;
  }
  function renderBar() {
    if (gateOpen() || !G.status) { const b = document.getElementById('seoos-bar'); if (b) b.hidden = true; return; }
    const b = bar(); b.hidden = false;
    const p = b.querySelector('#g-pill'); const s = G.status;
    const sy = G.sync[curKey()] || {};
    let dot = '', lbl;
    if (!s.configured) { lbl = 'Google: not set up'; dot = ''; }
    else if (!s.connected) { lbl = 'Connect Google'; dot = ''; }
    else {
      const m = curMap();
      const parts = [m.ga4 ? 'GA4' : null, m.gsc ? 'GSC' : null].filter(Boolean);
      lbl = parts.length ? parts.join(' + ') + ' · ' + s.email : 'Choose GA4 / GSC · ' + s.email;
      dot = sy.error ? 'bad' : !parts.length ? 'warn' : sy.ok ? 'ok' : 'warn';
    }
    p.classList.toggle('busy', G.busy);
    p.innerHTML = `${GLOGO}<span class="lbl">${esc(lbl)}</span>${s.connected ? `<span class="dot ${dot}"></span>` : ''}`;
    p.title = s.connected ? 'Google Analytics 4 and Search Console settings' : s.configured ? 'Sign in with Google to load GA4 and Search Console' : 'Google sign-in is not configured on this site';
  }

  /* ---------- dashboard property ↔ Google property mapping ---------- */
  const SEO = () => window.SEO;
  const ready = () => !!(SEO() && SEO().S && SEO().render && window.dash && SEO().properties);
  function curProp() {
    if (!ready()) return null;
    const S = SEO().S; const P = window.dash.params();
    const props = SEO().properties(S.custom, S.overrides) || [];
    return props.find((p) => p.pid === S.pid) || props.find((p) => p.domain === P.domain) || null;
  }
  const curKey = () => { const p = curProp(); return p ? p.pid : '_'; };
  function guess(p) {
    const out = { ga4: null, gsc: null };
    if (!p || !G.props) return out;
    const dom = String(p.domain || '').toLowerCase().replace(/^www\./, '');
    const stem = dom.split('.')[0];
    if (p.ga4 && /^(properties\/)?\d+$/.test(String(p.ga4))) out.ga4 = 'properties/' + String(p.ga4).replace(/^properties\//, '');
    if (p.gsc) out.gsc = p.gsc;
    if (!out.gsc) {
      const s = G.props.gsc.find((x) => x.site.toLowerCase() === 'sc-domain:' + dom) || G.props.gsc.find((x) => x.site.toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') === dom);
      if (s) out.gsc = s.site;
    }
    if (!out.ga4 && stem) { const g = G.props.ga4.find((x) => (x.name + ' ' + x.account).toLowerCase().includes(stem)); if (g) out.ga4 = g.id; }
    return out;
  }
  function curMap() {
    const p = curProp(); if (!p) return {};
    if (!mapStore[p.pid] && G.props) { const gss = guess(p); if (gss.ga4 || gss.gsc) { mapStore[p.pid] = Object.assign({ auto: true }, gss); saveMap(); } }
    return mapStore[p.pid] || {};
  }
  async function loadProps(force) {
    if (G.props && !force) return G.props;
    if (loadProps.p) return loadProps.p;
    loadProps.p = (async () => {
      try { G.props = await api('/api/google/properties'); G.propsErr = null; G.propsAt = Date.now(); try { localStorage.setItem('seoos_gprops', JSON.stringify({ ga4: G.props.ga4, gsc: G.props.gsc })); } catch (e) { /* ignore */ } }
      catch (e) { G.propsErr = e.message; G.propsErrAt = Date.now(); if (e.status === 401 || e.code === 'google_reauth' || e.code === 'google_not_connected') await loadStatus(); }
      loadProps.p = null;
      if (ready()) { SEO().render(); refreshPropMenu(); }
      return G.props;
    })();
    return loadProps.p;
  }

  /* ---------- sync: Google rows → dashboard first-party slots ---------- */
  const minD = (a, b) => (!a ? b : !b ? a : a < b ? a : b), maxD = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
  async function syncNow(force) {
    if (!ready() || !G.status || !G.status.connected || gateOpen()) return;
    const p = curProp(); if (!p) return;
    const m = curMap(); const P = window.dash.params();
    if (!P.start || !P.end) return;
    const key = [p.pid, m.ga4, m.gsc, P.start, P.end, P.cmp_start, P.cmp_end].join('|');
    if (!force && key === G.key) return;
    G.key = key;
    const S = SEO().S; const imp = (S.imports[p.pid] = S.imports[p.pid] || {});
    ['ga4', 'gsc'].forEach((t) => { if (imp[t] && imp[t].live && !m[t]) delete imp[t]; });
    if (!m.ga4 && !m.gsc) { G.sync[p.pid] = { ok: false, note: 'No GA4 property or Search Console site chosen yet.' }; SEO().render(); renderBar(); renderPanel(); return; }
    const lo = minD(P.start, P.cmp_start), hi = maxD(P.end, P.cmp_end);
    G.busy = true; renderBar(); renderPanel();
    const res = {};
    await Promise.all([
      m.ga4 ? api('/api/google/data', { kind: 'ga4', id: m.ga4, start: lo, end: hi }).then((j) => (res.ga4 = j), (e) => (res.ga4e = e)) : null,
      m.gsc ? api('/api/google/data', { kind: 'gsc', id: m.gsc, start: lo, end: hi }).then((j) => (res.gsc = j), (e) => (res.gsce = e)) : null,
      m.gsc ? api('/api/google/data', { kind: 'gscq', id: m.gsc, start: P.start, end: P.end }).then((j) => (res.gscq = j), (e) => (res.gscqe = e)) : null,
    ]);
    if (key !== G.key) return; // superseded by a newer range/property
    G.busy = false;
    const at = new Date().toLocaleString();
    if (res.ga4) imp.ga4 = { name: 'GA4 API · ' + gaName(m.ga4), rows: res.ga4.rows, at, live: true, filter: res.ga4.filter };
    if (res.gsc) imp.gsc = { name: 'Search Console API · ' + m.gsc, rows: res.gsc.rows, qrows: res.gscq ? res.gscq.rows : [], qrange: [P.start, P.end], qcut: res.gscq && res.gscq.cut, at, live: true };
    const errs = [res.ga4e && 'GA4: ' + res.ga4e.message, res.gsce && 'Search Console: ' + res.gsce.message, res.gscqe && 'Search Console queries: ' + res.gscqe.message].filter(Boolean);
    G.sync[p.pid] = { ok: !errs.length, error: errs.join(' · ') || null, at, ga4n: res.ga4 ? res.ga4.rows.length : null, gscn: res.gsc ? res.gsc.rows.length : null, gscqn: res.gscq ? res.gscq.rows.length : null };
    if ([res.ga4e, res.gsce].some((e) => e && (e.code === 'google_reauth' || e.code === 'google_not_connected'))) await loadStatus();
    if (Object.values(SEO().TYPE_LABEL || {}).length) SEO().TYPE_LABEL.imp = 'Google API (live) or imported file';
    SEO().render(); renderBar(); renderPanel();
    if (errs.length) toast(errs.join(' · '), 8000);
  }
  const gaName = (id) => { const g = G.props && G.props.ga4.find((x) => x.id === id); return g ? g.name + ' (' + id.replace('properties/', '') + ')' : id; };

  // Search Console query table: use the query × page rows fetched for the current range.
  function patchViews() {
    const V = SEO() && SEO().V;
    if (!V || !V.lowCtr || V.lowCtr._g) return;
    const orig = V.lowCtr;
    V.lowCtr = function (m, gsc) {
      if (!gsc || !gsc.live) return orig.apply(this, arguments);
      if (!gsc.qrange || gsc.qrange[0] !== m.cur.start || gsc.qrange[1] !== m.cur.end) return '<div class="so-empty"><b>Loading Search Console queries…</b>Fetching query and page rows for this date range.</div>';
      const rows = (gsc.qrows || []).map((r) => Object.assign({}, r, { date: m.cur.start }));
      return orig.call(this, m, Object.assign({}, gsc, { rows })).replace('(session only)', '(live from the Search Console API' + (gsc.qcut ? ', top 5,000 query-page rows' : '') + ')');
    };
    V.lowCtr._g = true;
  }

  /* ---------- settings panel ---------- */
  function openPanel() { G.open = true; renderPanel(); if (G.status && G.status.connected) loadProps().then(renderPanel); }
  function closePanel() { G.open = false; const el = document.getElementById('g-panel'); if (el) el.remove(); document.getElementById('g-pill') && document.getElementById('g-pill').focus(); }
  function renderPanel() {
    if (!G.open) return;
    let el = document.getElementById('g-panel');
    const first = !el;
    if (!el) { el = document.createElement('div'); el.id = 'g-panel'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'g-h'); document.body.appendChild(el); el.addEventListener('click', (e) => { if (e.target === el) closePanel(); }); }
    const keep = {}; ['g-ga4', 'g-gsc'].forEach((id) => { const x = el.querySelector('#' + id); if (x && x.dataset.touched) keep[id] = x.value; });
    const s = G.status || {}; const p = curProp(); const m = Object.assign({}, curMap()); const sy = (p && G.sync[p.pid]) || {};
    if ('g-ga4' in keep) m.ga4 = keep['g-ga4']; if ('g-gsc' in keep) m.gsc = keep['g-gsc'];
    let body;
    if (!s.configured) {
      body = `<p>Google sign-in needs an OAuth client. In Vercel → this project → Settings → Environment Variables add <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> (Production), then redeploy.</p><p>Redirect URI to register in Google Cloud: <code>${esc(location.origin)}/api/google/callback</code></p>`;
    } else if (!s.connected) {
      body = `<p>Sign in with a Google account that can view this property in GA4 and Search Console. Access is read-only.</p><div class="row"><button class="pri" data-g="connect">Continue with Google</button></div>`;
    } else {
      const ga = G.props ? G.props.ga4 : [], gs = G.props ? G.props.gsc : [];
      const opt = (v, t, sel) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(t)}</option>`;
      body = `<p>Signed in as <b>${esc(s.email)}</b>. Choose which Google data belongs to the dashboard property <b>${esc(p ? p.name + ' (' + p.domain + ')' : '—')}</b>.</p>
        ${!G.props && !G.propsErr ? '<p>Loading your GA4 properties and Search Console sites…</p>' : ''}
        ${G.propsErr ? `<p class="bad">${esc(G.propsErr)}</p>` : ''}
        ${G.props && G.props.errors && G.props.errors.ga4 ? `<p class="bad">GA4: ${esc(G.props.errors.ga4)}</p>` : ''}
        ${G.props && G.props.errors && G.props.errors.gsc ? `<p class="bad">Search Console: ${esc(G.props.errors.gsc)}</p>` : ''}
        <label for="g-ga4">Google Analytics 4 property</label>
        <select id="g-ga4" ${G.props ? '' : 'disabled'}>${opt('', ga.length ? 'Not connected' : 'No GA4 properties visible to this account', m.ga4 || '')}${ga.map((g) => opt(g.id, g.name + ' — ' + g.account + ' (' + g.id.replace('properties/', '') + ')', m.ga4)).join('')}</select>
        <label for="g-gsc">Search Console property</label>
        <select id="g-gsc" ${G.props ? '' : 'disabled'}>${opt('', gs.length ? 'Not connected' : 'No Search Console sites visible to this account', m.gsc || '')}${gs.map((x) => opt(x.site, x.site + ' — ' + x.permission.replace(/^site/, ''), m.gsc)).join('')}</select>
        ${m.auto ? '<p>Pre-selected by matching the domain; change it if it is wrong.</p>' : ''}
        <div class="st">
          ${G.busy ? '<div>Loading data from Google…</div>' : ''}
          ${sy.at ? `<div>Last loaded ${esc(sy.at)}${sy.ga4n != null ? ` · GA4 <span class="ok">${sy.ga4n} days</span>` : ''}${sy.gscn != null ? ` · GSC <span class="ok">${sy.gscn} days, ${sy.gscqn || 0} query-page rows</span>` : ''}</div>` : ''}
          ${sy.error ? `<div class="bad">${esc(sy.error)}</div>` : ''}
          ${sy.note ? `<div class="warn">${esc(sy.note)}</div>` : ''}
          <div>GA4 figures are Organic Search sessions, key events and revenue (session default channel group). Search Console figures are web search clicks, impressions, CTR and position. Both follow the dashboard's date range and comparison.</div>
        </div>
        <div class="row"><button class="pri" data-g="save" ${G.props ? '' : 'disabled'}>Save &amp; load data</button><button data-g="reload" ${G.busy ? 'disabled' : ''}>Refresh</button><button data-g="switch">Use another Google account</button><button data-g="disconnect">Disconnect Google</button></div>`;
    }
    el.innerHTML = `<div class="gp"><h2 id="g-h">${GLOGO}Google data</h2>${body}<div class="row" style="justify-content:flex-end;margin-top:12px"><button data-g="close">Close</button></div></div>`;
    el.querySelectorAll('[data-g]').forEach((b) => b.addEventListener('click', () => act(b.dataset.g)));
    ['g-ga4', 'g-gsc'].forEach((id) => { const x = el.querySelector('#' + id); if (x) { if (id in keep) x.dataset.touched = '1'; x.addEventListener('change', () => (x.dataset.touched = '1')); } });
    if (first) { const f = el.querySelector('select,button.pri,button'); if (f) f.focus(); }
  }
  async function act(a) {
    const p = curProp();
    if (a === 'close') return closePanel();
    if (a === 'connect' || a === 'switch') { location.href = '/api/google/login'; return; }
    if (a === 'disconnect') {
      await api('/api/google/logout', {}).catch(() => null);
      if (ready()) Object.values(SEO().S.imports).forEach((imp) => ['ga4', 'gsc'].forEach((t) => { if (imp[t] && imp[t].live) delete imp[t]; }));
      G.props = null; G.key = null; G.sync = {}; await loadStatus(); if (ready()) SEO().render(); renderPanel(); toast('Google disconnected. GA4 and Search Console data were removed from the dashboard.');
      return;
    }
    if (a === 'save' && p) {
      const ga4 = document.getElementById('g-ga4').value || null, gsc = document.getElementById('g-gsc').value || null;
      mapStore[p.pid] = { ga4, gsc }; saveMap(); syncNow(true); return;
    }
    if (a === 'reload') { await loadProps(true); renderPanel(); syncNow(true); }
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && G.open) closePanel(); });

  // Connections & Settings table: describe live Google sources accurately.
  const FIX = [
    ['Not used in this build (Semrush only). Clicks, impressions, CTR and queries need GSC. Your account also has a Windsor.ai connector that can read GSC — ask Claude to add it.', 'Live from the Search Console API with the signed-in Google account (read-only). Manage it with the Google button at the bottom of the page.'],
    ['Not used in this build. Sessions, key events and revenue need GA4.', 'Live from the GA4 Data API with the signed-in Google account (read-only): Organic Search sessions, key events and revenue.'],
  ];
  function fixText() {
    if (!ready()) return;
    const p = curProp(); const imp = p && SEO().S.imports[p.pid];
    if (!imp || !((imp.gsc && imp.gsc.live) || (imp.ga4 && imp.ga4.live))) return;
    document.querySelectorAll('#so-app td').forEach((td) => {
      if (td.dataset.gfix) return;
      let h = td.innerHTML, ch = false;
      FIX.forEach(([a, b], i) => { const t = i === 0 ? imp.gsc : imp.ga4; if (t && t.live && h.includes(a)) { h = h.replace(a, b); ch = true; } });
      if (/API · /.test(td.textContent) && h.includes('(session)')) { h = h.replace('(session)', '(live)').replace('>Imported<', '>Connected<'); ch = true; }
      if (ch) { td.innerHTML = h; td.dataset.gfix = '1'; }
    });
  }
  new MutationObserver(() => { clearTimeout(fixText._t); fixText._t = setTimeout(() => { fixText(); fixPropMenu(); }, 50); }).observe(document.documentElement, { childList: true, subtree: true });

  /* ---------- one property list: Semrush projects + Search Console sites + GA4 properties ---------- */
  let cachedProps = null;
  try { cachedProps = JSON.parse(localStorage.getItem('seoos_gprops') || 'null'); } catch (e) { cachedProps = null; }
  const rootOfUrl = (s) => {
    let d = String(s || '').trim().toLowerCase();
    if (d.startsWith('sc-domain:')) d = d.slice(10);
    d = d.replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/^www\./, '');
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d) ? d : null;
  };
  function googleProps() {
    const src = (G.status && G.status.connected && G.props) || cachedProps;
    if (!src) return [];
    const by = {};
    (src.gsc || []).forEach((s) => {
      const d = rootOfUrl(s.site); if (!d) return;
      const o = (by[d] = by[d] || { domain: d });
      if (!o.gsc || s.site.startsWith('sc-domain:')) o.gsc = s.site; // prefer the domain property
    });
    (src.ga4 || []).forEach((g) => {
      const d = rootOfUrl(g.uri) || rootOfUrl(g.name); if (!d) return;
      const o = (by[d] = by[d] || { domain: d });
      if (!o.ga4) { o.ga4 = g.id; o.ga4Name = g.name; }
    });
    return Object.values(by).map((o) => ({ pid: 'g:' + o.domain, name: o.domain.charAt(0).toUpperCase() + o.domain.slice(1), domain: o.domain, canonical: null, brand: o.domain.split('.')[0], aliases: [o.domain.split('.')[0], o.domain], project_id: null, campaign_id: null, database: 'us', device: 'desktop', language: null, timezone: null, competitors: [], seed: null, logo: null, ga4: o.ga4 || null, gsc: o.gsc || null, origin: 'google' }));
  }
  function patchProperties() {
    const X = SEO();
    if (!X || !X.properties || X.properties._g) return;
    const orig = X.properties;
    X.properties = function (custom, overrides) {
      const out = orig.apply(this, arguments);
      googleProps().forEach((gp) => {
        const e = out.find((p) => p.domain === gp.domain);
        if (e) { if (!e.ga4 && gp.ga4) e.ga4 = gp.ga4; if (!e.gsc && gp.gsc) e.gsc = gp.gsc; e.gsrc = true; return; }
        const o = overrides && overrides[gp.pid];
        out.push(o ? Object.assign(gp, o) : gp);
      });
      return out;
    };
    X.properties._g = true;
  }
  // property menu wording
  function propsNote() {
    if (!G.status || !G.status.configured) return '';
    if (!G.status.connected) return 'Connect Google (button at the bottom of the page) to add your Search Console and GA4 websites to this list.';
    if (G.propsErr) return 'Could not load your Search Console / GA4 websites: ' + G.propsErr + ' Retrying automatically.';
    if (!G.props) return 'Loading your websites from Search Console and GA4…';
    const n = googleProps().length;
    return n + ' website' + (n === 1 ? '' : 's') + ' from Search Console and GA4 (' + G.props.gsc.length + ' Search Console, ' + G.props.ga4.length + ' GA4) are merged into this list.';
  }
  function refreshPropMenu() {
    const pop = document.getElementById('so-prop-pop'); const q = document.getElementById('so-prop-q');
    if (pop && q && !pop.classList.contains('hide')) q.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function fixPropMenu() {
    const pop = document.getElementById('so-prop-pop'); if (!pop) return;
    let gn = pop.querySelector('.g-propnote');
    const txt = propsNote();
    if (txt) { if (!gn) { gn = document.createElement('p'); gn.className = 'cap muted g-propnote'; const list = pop.querySelector('.list'); if (list) list.after(gn); else pop.appendChild(gn); } if (gn.textContent !== txt) gn.textContent = txt; }
    pop.querySelectorAll('p.cap.bad').forEach((p) => { if (/Could not list Semrush projects/.test(p.textContent)) { p.className = 'cap muted'; p.textContent = 'Semrush projects are unavailable right now (see Semrush status in Connections & Settings).'; } });
    if (!ready()) return;
    const props = SEO().properties(SEO().S.custom, SEO().S.overrides);
    pop.querySelectorAll('[data-act="prop-pick"]').forEach((b) => {
      if (b.dataset.gfix) return;
      const p = props.find((x) => x.pid === b.dataset.pid); const sm = b.querySelector('small'); if (!p || !sm) return;
      const tags = [p.project_id ? 'Semrush project' : null, p.gsc ? 'Search Console' : null, p.ga4 ? 'GA4' : null].filter(Boolean);
      sm.textContent = p.domain + ' · ' + (tags.join(' + ') || 'domain only') + (p.origin === 'custom' ? ' · added by you' : '');
      b.dataset.gfix = '1';
    });
  }
  // Refresh: retry every Semrush source of this view (including failed ones) and reload Google data
  function patchRefresh() {
    const A = SEO() && SEO().act;
    if (!A || !A.fetch_data || A.fetch_data._g) return;
    A.fetch_data = function () {
      const m = SEO().curModel; let n = 0;
      if (m && m.need) [...m.need].forEach((id) => { try { const s = window.dash.data(id); if (s && s.status !== 'missing') { window.dash.refresh(id); n++; } } catch (e) { /* ignore */ } });
      let g = '';
      if (G.status && G.status.connected) { G.key = null; loadProps(true).then(() => syncNow(true)); g = ' and reloading GA4 / Search Console from Google'; }
      return { ok: true, msg: 'Refreshing ' + n + ' Semrush source' + (n === 1 ? '' : 's') + g + '.' };
    };
    A.fetch_data._g = true;
  }

  /* ---------- main loop ---------- */
  let wasGate = null;
  async function tick() {
    const g = gateOpen();
    if (g !== wasGate) { wasGate = g; await loadStatus(); }
    if (g) return;
    if (SEO() && SEO().properties) patchProperties();
    if (G.status && G.status.connected && !loadProps.p && (!G.props && (!G.propsErr || Date.now() - G.propsErrAt > 45000))) loadProps();
    if (SEO() && SEO().toast && !SEO().toast._g) { const ot = SEO().toast; SEO().toast = function (txt) { return ot.call(this, txt === 'Refreshing from Semrush' ? 'Refreshing Semrush, GA4 and Search Console' + (G.status && G.status.connected ? '' : ' (connect Google for GA4 / Search Console)') : txt); }; SEO().toast._g = true; }
    if (ready()) {
      patchViews(); patchRefresh(); fixPropMenu();
      if (pendingMsg) { toast(pendingMsg.text, 7000); if (pendingMsg.ok) setTimeout(openPanel, 400); pendingMsg = null; }
      if (G.status && G.status.connected) syncNow(false);
    }
    renderBar();
  }
  setInterval(tick, 1500);
  setTimeout(tick, 300);
})();
