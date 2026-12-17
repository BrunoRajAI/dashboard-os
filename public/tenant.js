/* SEO OS — multi-client logins (added 2026-10-26). Loads after google.js.
   The server decides what each login may see (api/_lib.js): the master dashboard (DASHBOARD_PASSWORD) sees every
   property with GA4 + Search Console only (no Semrush, no Assistant agent, since 2026-10-27), the Partner Group login
   its 13 sites with Semrush, and each client login one website (Semrush once a key is saved).
   This script keeps the page in step with it:
   - the property list shows only the login's websites (Google and cached lists included) and switches away from
     anything else; cached Google lists from another login in the same browser are cleared;
   - only the master connects Google; the Partner Group and clients cannot add properties or attach their own Google
     account — they use the master's agency connection automatically (GA4 / GSC matched to each site by domain);
   - the bottom bar shows which login is active;
   - the master dashboard gets "Client logins": pick a website, type a password, save — the client can sign in at once
     (same shared Google account for every login; no Vercel changes or redeploys);
   - Settings menu: "Semrush API key" card — a client login saves / replaces / removes the key for its own website. */
(function () {
  'use strict';
  const css = `
body[data-login] #so-prop-pop details{display:none !important}
body[data-login="client"] #g-panel [data-g="switch"],body[data-login="client"] #g-panel [data-g="disconnect"],body[data-login="client"] #g-panel [data-g="connect"]{display:none !important}
body[data-login="client"][data-gconn="0"] #g-pill{display:none !important}
/* only the master connects Google; the Partner Group and clients use that agency connection automatically */
body[data-tenant="group"] #g-panel [data-g="switch"],body[data-tenant="group"] #g-panel [data-g="disconnect"],body[data-tenant="group"] #g-panel [data-g="connect"]{display:none !important}
body[data-tenant="group"][data-gconn="0"] #g-pill{display:none !important}
body[data-tenant="group"][data-gconn="0"] .g-propnote,body[data-tenant="client"][data-gconn="0"] .g-propnote{display:none !important}
/* master dashboard: no Assistant agent */
body[data-tenant="main"] #so-chat,body[data-tenant="main"] #so-chat-btn{display:none !important}
.tn-badge{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--color-border-line);background:var(--color-panel);color:var(--color-fg);border-radius:999px;padding:5px 11px;font:12px var(--font-anthropic-sans);max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tn-badge b{font-weight:600}
.tn-admin{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;box-sizing:border-box;margin:8px 0 6px;padding:9px 12px;border:1px solid var(--color-border-line);border-radius:10px;background:var(--color-panel);color:var(--color-fg);font:600 13px var(--font-anthropic-sans);cursor:pointer;text-align:left;transition:background .15s ease,border-color .15s ease}
.tn-admin:hover{border-color:var(--color-fg-muted);background:var(--color-bg)}
.tn-admin small{font-weight:400;color:var(--color-fg-muted);font-size:11.5px}
/* bottom bar: compact, bottom-right, never over menus or content */
body[data-login] #seoos-bar{left:auto !important;right:14px !important;transform:none !important;bottom:10px !important;gap:6px !important;z-index:60 !important;flex-wrap:wrap;justify-content:flex-end;max-width:calc(100vw - 28px)}
body[data-login] #seoos-bar .g-pill,body[data-login] #seoos-bar .tn-badge,body[data-login] #seoos-bar #seoos-logout{font-size:11.5px !important;padding:4px 10px !important;box-shadow:0 2px 8px rgba(0,0,0,.18)}
body[data-login] #seoos-bar .g-pill .lbl{max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
body[data-login]{padding-bottom:52px}
body[data-login] #so-prop-pop{z-index:1000 !important;max-height:calc(100vh - 150px);overflow:auto;overscroll-behavior:contain}
#tn-panel{position:fixed;inset:0;z-index:1001;display:grid;place-items:center;background:color-mix(in srgb,var(--color-bg) 70%,transparent);backdrop-filter:blur(4px);padding:16px}
#tn-panel .tp{width:min(760px,100%);max-height:calc(100vh - 32px);overflow:auto;background:var(--color-panel);border:1px solid var(--color-border-line);border-radius:16px;padding:22px;box-shadow:var(--cds-shadow-popover)}
#tn-panel h2{margin:0 0 4px;font:400 22px var(--font-anthropic-serif)}
#tn-panel h3{margin:18px 0 6px;font:600 14px var(--font-anthropic-sans)}
#tn-panel p,#tn-panel li{margin:6px 0;color:var(--color-fg-muted);font-size:13px;line-height:1.5}
#tn-panel ol{padding-left:18px;margin:6px 0}
#tn-panel table{width:100%;border-collapse:collapse;font-size:12.5px;margin-top:6px}
#tn-panel th,#tn-panel td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--color-border-line);vertical-align:middle}
#tn-panel th{font-weight:600;color:var(--color-fg-muted);font-size:11.5px;text-transform:uppercase;letter-spacing:.03em}
#tn-panel td code{font-size:11.5px;word-break:break-all}
#tn-panel .tw{overflow-x:auto}
#tn-panel button{padding:7px 12px;border-radius:9px;border:1px solid var(--color-border-line);background:var(--color-panel);color:var(--color-fg);font:600 12.5px var(--font-anthropic-sans);cursor:pointer}
#tn-panel button.pri{background:var(--color-fg);color:var(--color-bg);border-color:var(--color-fg)}
#tn-panel button.sm{padding:3px 8px;font-size:11.5px}
#tn-panel .row{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;align-items:center}
#tn-panel .ok{color:var(--color-ok)}#tn-panel .bad{color:var(--color-bad)}#tn-panel .warn{color:var(--color-warn)}
#tn-panel .pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;border:1px solid var(--color-border-line)}
#tn-panel .pill.on{color:var(--color-ok);border-color:currentColor}
#tn-panel .box{border:1px solid var(--color-border-line);border-radius:10px;padding:10px 12px;background:var(--color-bg);margin-top:8px;font-size:12.5px}
#tn-panel input{padding:6px 9px;border:1px solid var(--color-border-line);border-radius:8px;background:var(--color-bg);color:var(--color-fg);font:12.5px var(--font-anthropic-sans);width:150px}
#tn-panel .add{display:flex;gap:8px;flex-wrap:wrap;align-items:center;border:1px solid var(--color-border-line);border-radius:12px;padding:12px;background:var(--color-bg);margin-top:8px}
#tn-panel .add select{padding:7px 9px;border:1px solid var(--color-border-line);border-radius:8px;background:var(--color-panel);color:var(--color-fg);font:12.5px var(--font-anthropic-sans);min-width:220px}
#tn-panel .add input{width:200px}
#tn-panel .q{width:100%;max-width:260px;margin-top:8px}
#tn-panel .grp{color:var(--color-fg-muted);font-size:11.5px}
#tn-panel.inline{position:static;display:block;inset:auto;z-index:auto;background:none;backdrop-filter:none;padding:0}
#tn-panel.inline .tp{width:auto;max-height:none;overflow:visible;box-shadow:none}#tn-panel.inline .tp>h2:first-child{display:none}
#tn-sem h3{margin:0;font-size:15px}#tn-sem p{margin:6px 0;font-size:13px;line-height:1.5}#tn-sem .note{color:var(--color-fg-muted);font-size:12px}
#tn-sem .ok{color:var(--color-ok)}#tn-sem .bad{color:var(--color-bad)}
#tn-sem .pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;border:1px solid var(--color-border-line)}#tn-sem .pill.on{color:var(--color-ok);border-color:currentColor}
#tn-sem .add{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px}
#tn-sem input{padding:7px 10px;border:1px solid var(--color-border-line);border-radius:8px;background:var(--color-bg);color:var(--color-fg);font:12.5px var(--font-anthropic-sans);width:280px;max-width:100%}
#tn-sem button{padding:7px 12px;border-radius:9px;border:1px solid var(--color-border-line);background:var(--color-panel);color:var(--color-fg);font:600 12.5px var(--font-anthropic-sans);cursor:pointer}
#tn-sem button.pri{background:var(--color-fg);color:var(--color-bg);border-color:var(--color-fg)}#tn-sem button:disabled{opacity:.6;cursor:default}
@media (max-width:560px){.tn-badge{max-width:150px}body[data-login] #seoos-bar{right:8px !important;left:8px !important;justify-content:center}body[data-login]{padding-bottom:90px}#tn-panel .add select,#tn-panel .add input{width:100%;min-width:0}}`;
  const st = document.createElement('style'); st.id = 'tn-css'; st.textContent = css; document.head.appendChild(st);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } };
  const lsDel = (k) => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } };
  const rootOf = (s) => {
    let d = String(s || '').trim().toLowerCase();
    if (d.startsWith('sc-domain:')) d = d.slice(10);
    d = d.replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/^www\./, '');
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d) ? d : null;
  };

  let LOGIN = null, loading = false, gconn = null;
  // master dashboard: Semrush is off — answer Semrush requests locally (the server refuses them too) so no calls are made
  if (!window.fetch._tnSem) {
    const of = window.fetch;
    const f = function (url, opts) {
      try {
        const u = typeof url === 'string' ? url : url && url.url;
        if (LOGIN && LOGIN.kind === 'main' && u && /^\/api\/semrush\b/.test(u)) return Promise.resolve(new Response(JSON.stringify({ error: 'Semrush is turned off for the master dashboard.', code: 'semrush_master_off' }), { status: 403, headers: { 'Content-Type': 'application/json' } }));
      } catch (e) { /* ignore */ }
      return of.apply(this, arguments);
    };
    f._tnSem = true; window.fetch = f;
  }
  const gateOpen = () => { const g = document.getElementById('seoos-gate'); return !!(g && !g.hidden); };
  const allowed = (dom) => { const d = rootOf(dom); return !!(LOGIN && d && (LOGIN.all || LOGIN.domains.some((a) => d === a || d.endsWith('.' + a)))); };
  const loginId = () => (LOGIN ? (LOGIN.kind === 'client' ? 'client:' + LOGIN.domains[0] : LOGIN.kind) : null);
  async function getJson(url, opts) {
    const r = await fetch(url, Object.assign({ credentials: 'same-origin' }, opts || {}));
    let j = null; try { j = await r.json(); } catch (e) { /* ignore */ }
    if (!r.ok) { const e = new Error((j && j.error) || 'Request failed (' + r.status + ')'); e.status = r.status; throw e; }
    return j;
  }
  async function load() {
    if (loading) return; loading = true;
    try {
      const j = await getJson('/api/session');
      LOGIN = j && j.authed && j.login ? j.login : null;
      if (LOGIN) {
        const id = loginId();
        if (lsGet('seoos_login') !== id) { ['seoos_gprops', 'seoos_gmap'].forEach(lsDel); lsSet('seoos_login', id); }
        document.body.dataset.login = LOGIN.kind === 'client' ? 'client' : 'main'; // the Partner Group login can connect Google like the admin
        document.body.dataset.tenant = LOGIN.kind; // main = master dashboard (no Assistant, no Semrush), group, client
        try { const g = await getJson('/api/google/status'); gconn = !!(g && g.connected); } catch (e) { gconn = null; }
        document.body.dataset.gconn = gconn ? '1' : '0';
      }
    } catch (e) { LOGIN = null; }
    loading = false;
  }

  /* ---------- property list: only this login's websites ---------- */
  function patch() {
    const X = window.SEO;
    if (!X || !X.properties || !X.properties._g || X.properties._t) return false; // wait for google.js to add the Google list first
    const orig = X.properties;
    const f = function () { const out = orig.apply(this, arguments) || []; return LOGIN ? out.filter((p) => allowed(p.domain)).map(tidy) : []; };
    f._g = true; f._t = true; X.properties = f;
    return true;
  }
  // readable property names: known site names first; never show a raw URL as the name
  function tidy(p) {
    const d = rootOf(p.domain) || p.domain;
    const known = LOGIN && LOGIN.names && LOGIN.names[d];
    const raw = String(p.name || '');
    if (known && (!raw || /^https?:\/\//i.test(raw) || raw.toLowerCase().replace(/^www\./, '') === String(d).toLowerCase())) p.name = known;
    else if (/^https?:\/\//i.test(raw) || !raw) p.name = d;
    return p;
  }
  function keepOnOwn() {
    const X = window.SEO; if (!X || !X.S || !X.act || !X.properties || !X.properties._t) return;
    const list = X.properties(X.S.custom, X.S.overrides);
    if (!list.length || list.some((p) => p.pid === X.S.pid)) return;
    try { X.act.select_property(list[0].pid, { noUndo: true }); X.render(); } catch (e) { /* ignore */ }
  }

  /* ---------- bottom bar badge ---------- */
  function badge() {
    const bar = document.getElementById('seoos-bar'); if (!bar || !LOGIN) return;
    let b = document.getElementById('tn-badge');
    if (!b) { b = document.createElement('span'); b.id = 'tn-badge'; b.className = 'tn-badge'; bar.insertBefore(b, bar.firstChild); }
    const html = LOGIN.kind === 'client' ? `<b>Client</b> · ${esc(LOGIN.domains[0])}` : LOGIN.all ? `<b>${esc(LOGIN.name)}</b> · all properties` : `<b>${esc(LOGIN.name)}</b> · ${LOGIN.domains.length} sites`;
    if (b.innerHTML !== html) { b.innerHTML = html; b.title = LOGIN.kind === 'client' ? 'Client login for ' + LOGIN.domains[0] : LOGIN.all ? 'Master dashboard: every property' : LOGIN.name + ': ' + LOGIN.domains.join(', '); }
  }

  /* ---------- admin: client logins ---------- */
  // Since 2026-10-27 "Client logins" is its own sidebar menu on the master dashboard (adminmenus.js mounts the panel
  // inline through window.SEOTN); the property menu no longer carries a button for it.
  function adminButton() {
    return;
    const pop = document.getElementById('so-prop-pop'); if (!pop || pop.querySelector('.tn-admin')) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'tn-admin';
    b.innerHTML = '<span>Client logins</span><small>Add a website login →</small>';
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openPanel(); });
    const q = pop.querySelector('#so-prop-q');
    if (q && q.parentNode === pop) q.after(b); else pop.insertBefore(b, pop.firstChild);
  }
  const P = { open: false, data: null, err: null, copied: null, msg: null };
  function openPanel() { P.open = true; P.data = null; P.err = null; render(); getJson('/api/session?clients=1').then((j) => { P.data = j; render(); }, (e) => { P.err = e.message; render(); }); }
  function closePanel() { if (P.inline) return; P.open = false; const el = document.getElementById('tn-panel'); if (el) el.remove(); }
  window.SEOTN = { mount() { const host = document.getElementById('tn-panel'); if (!host || !LOGIN || LOGIN.kind !== 'main') return; P.inline = true; P.open = true; host.dataset.m = '1'; if (P.data) { render(); getJson('/api/session?clients=1').then((j) => { P.data = j; render(); }, () => {}); } else openPanel(); } };
  function render() {
    if (!P.open) return;
    let el = document.getElementById('tn-panel');
    if (!el && P.inline) { P.open = false; return; } // the sidebar menu was left
    if (!el) { el = document.createElement('div'); el.id = 'tn-panel'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'tn-h'); document.body.appendChild(el); el.addEventListener('click', (e) => { if (e.target === el) closePanel(); }); }
    const d = P.data;
    const ag = d && d.agency;
    const rows = d ? d.clients : [];
    const on = rows.filter((r) => r.login === 'dashboard' || r.login === 'vercel').length;
    const q = (P.q || '').toLowerCase();
    const shown = rows.filter((r) => !q || r.domain.includes(q));
    const opts = rows.filter((r) => !r.group).map((r) => `<option value="${esc(r.domain)}" ${P.pick === r.domain ? 'selected' : ''}>${esc(r.domain)}${r.login ? ' — has a login' : ''}</option>`).join('');
    const status = (r) => r.login === 'dashboard' ? `<span class="pill on">Active</span>${r.updated ? ` <span class="grp">set ${esc(String(r.updated).slice(0, 10))}</span>` : ''}`
      : r.login === 'vercel' ? `<span class="pill on">Active</span> <span class="grp">Vercel ${esc(r.variable)}</span>`
      : r.login === 'group' ? `<span class="pill">${esc(d.groupName)} login</span>` : '<span class="pill">No login</span>';
    el.innerHTML = `<div class="tp"><h2 id="tn-h">Client logins</h2>
      <p>This is the master dashboard: every property the shared Google account can see, with GA4 and Search Console (Semrush and the Assistant are off here). Give any property its own login and, if it has one, its own Semrush API key for that client login — the client sees only that website. ${esc(d ? d.groupName : 'Partner Group')} sites always use the Semrush key in Vercel.</p>
      <h3>Shared Google account</h3>
      ${!d ? '<p>Loading…</p>' : ag.connected ? `<p class="ok">Connected: <b>${esc(ag.email)}</b>${ag.since ? ' (since ' + esc(String(ag.since).slice(0, 10)) + ')' : ''}. Every dashboard reads GA4 and Search Console through this one account.</p>` : '<p class="warn">Not connected yet. Click the Google button at the bottom of the page and connect the Gmail that can see every property; it is saved for all logins automatically. Only this master dashboard can connect or replace it.</p>'}
      <h3>Add or change a client login</h3>
      ${!d ? '' : `<div class="add"><select id="tn-dom" aria-label="Website"><option value="">Choose a website…</option>${opts}</select>
        <input id="tn-pw" type="password" autocomplete="new-password" placeholder="Password (8+ characters)" aria-label="Password">
        <button class="pri" data-tn="save">Save login</button></div>
        <p class="grp">The client signs in at this same address with that password. Saving a new password for a website signs its client out everywhere. ${esc(d.groupName)} sites use the ${esc(d.groupName)} login${d.groupSet ? '' : ' (PARTNER_GROUP_PASSWORD is not set yet)'}.</p>`}
      <h3>Semrush API key for a property</h3>
      ${!d ? '' : `<div class="add"><select id="tn-sdom" aria-label="Website for the Semrush key"><option value="">Choose a website…</option>${rows.filter((r) => !r.group).map((r) => `<option value="${esc(r.domain)}" ${P.spick === r.domain ? 'selected' : ''}>${esc(r.domain)}${r.semrush === 'own' ? ' — has a key' : ''}</option>`).join('')}</select>
        <input id="tn-skey" type="password" autocomplete="off" placeholder="Semrush API key" aria-label="Semrush API key">
        <button class="pri" data-tn="semsave">Save key</button></div>
        <p class="grp">Semrush → Subscription info → API units → API key. Stored encrypted on the server; used only for that website's Semrush data in its client login (the master dashboard does not use Semrush). Units are charged to that Semrush account.</p>`}
      ${P.copied ? `<p class="ok">${esc(P.copied)}</p>` : ''}${P.msg ? `<p class="bad">${esc(P.msg)}</p>` : ''}
      <h3>All properties</h3>
      ${P.err ? `<p class="bad">${esc(P.err)}</p>` : !d ? '<p>Loading websites…</p>' : `
      ${d.note ? `<p class="warn">${esc(d.note)}</p>` : ''}
      <p>${rows.length} website${rows.length === 1 ? '' : 's'} · ${on} with their own login.</p>
      <input class="q" type="search" placeholder="Search websites" value="${esc(P.q || '')}" data-tn-q aria-label="Search websites">
      <div class="tw"><table><thead><tr><th>Website</th><th>Google data</th><th>Login</th><th>Semrush</th><th></th></tr></thead><tbody>
      ${shown.map((r) => `<tr><td>${esc(r.domain)}${r.group ? ` <span class="grp">· ${esc(d.groupName)}</span>` : ''}</td><td>${[r.gsc ? 'GSC' : null, r.ga4 ? 'GA4' : null].filter(Boolean).join(' + ') || '—'}</td><td>${status(r)}</td><td>${r.semrush === 'group' ? '<span class="pill on">Vercel key</span>' : r.semrush === 'own' ? `<span class="pill on">Own key ••${esc(r.semrushLast4 || '')}</span> <button class="sm" data-tn="semdel" data-d="${esc(r.domain)}">Remove</button>` : `<button class="sm" data-tn="spick" data-d="${esc(r.domain)}">Add key</button>`}</td><td>${r.group ? '' : `<button class="sm" data-tn="pick" data-d="${esc(r.domain)}">${r.login ? 'Change password' : 'Add login'}</button>${r.login === 'dashboard' ? ` <button class="sm" data-tn="remove" data-d="${esc(r.domain)}">Remove</button>` : ''}`}</td></tr>`).join('') || '<tr><td colspan="5">No websites found. Connect Google to list them.</td></tr>'}
      </tbody></table></div>`}
      ${P.inline ? '' : '<div class="row" style="justify-content:flex-end"><button data-tn="close">Close</button></div>'}</div>`;
    const qi = el.querySelector('[data-tn-q]'); if (qi) qi.addEventListener('input', () => { P.q = qi.value; const pos = qi.selectionStart; render(); const n = document.querySelector('#tn-panel [data-tn-q]'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* ignore */ } } });
    const sel = el.querySelector('#tn-dom'); if (sel) sel.addEventListener('change', () => { P.pick = sel.value; });
    const ssel = el.querySelector('#tn-sdom'); if (ssel) ssel.addEventListener('change', () => { P.spick = ssel.value; });
    el.querySelectorAll('[data-tn]').forEach((b) => b.addEventListener('click', () => act(b)));
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (err) { ok = false; } ta.remove(); return ok;
    }
  }
  async function act(b) {
    const a = b.dataset.tn;
    if (a === 'close') return closePanel();
    if (a === 'copy') { const ok = await copy(b.dataset.v); b.textContent = ok ? 'Copied' : 'Copy failed'; setTimeout(() => { b.textContent = 'Copy'; }, 1500); return; }
    if (a === 'pick') { P.pick = b.dataset.d; P.msg = null; P.copied = null; render(); const pw = document.getElementById('tn-pw'); if (pw) { pw.scrollIntoView({ block: 'center' }); pw.focus(); } return; }
    if (a === 'spick') { P.spick = b.dataset.d; P.msg = null; P.copied = null; render(); const k = document.getElementById('tn-skey'); if (k) { k.scrollIntoView({ block: 'center' }); k.focus(); } return; }
    if (a === 'semsave' || a === 'semdel') {
      const domain = a === 'semsave' ? (document.getElementById('tn-sdom') || {}).value : b.dataset.d;
      const key = a === 'semsave' ? (document.getElementById('tn-skey') || {}).value : undefined;
      P.msg = null; P.copied = null;
      if (!domain) { P.msg = 'Choose a website for the Semrush key first.'; return render(); }
      if (a === 'semdel' && !confirm('Remove the Semrush key for ' + domain + '?')) return;
      b.disabled = true;
      try {
        const j = await getJson('/api/session?' + (a === 'semsave' ? 'setsemrush' : 'delsemrush') + '=1', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ domain, key }) });
        P.copied = a === 'semsave' ? j.message : 'Semrush key removed for ' + domain + '.';
        P.data = await getJson('/api/session?clients=1');
      } catch (e) { P.msg = e.message; }
      return render();
    }
    if (a === 'save' || a === 'remove') {
      const domain = a === 'save' ? (document.getElementById('tn-dom') || {}).value : b.dataset.d;
      const password = a === 'save' ? (document.getElementById('tn-pw') || {}).value : undefined;
      P.msg = null; P.copied = null;
      if (!domain) { P.msg = 'Choose a website first.'; return render(); }
      if (a === 'remove' && !confirm('Remove the login for ' + domain + '? The client will be signed out.')) return;
      b.disabled = true;
      try {
        const j = await getJson('/api/session?' + (a === 'save' ? 'setlogin' : 'dellogin') + '=1', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ domain, password }) });
        P.copied = a === 'save' ? j.message : 'Login removed for ' + domain + '.';
        P.data = await getJson('/api/session?clients=1');
      } catch (e) { P.msg = e.message; }
      return render();
    }
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && P.open) closePanel(); });

  /* ---------- Google: one agency connection, set by the master ---------- */
  // Partner Group and client logins never go to Google themselves; if the shared connection is missing, say so instead
  let gChecked = 0;
  async function recheckGoogle() {
    if (!LOGIN || LOGIN.kind === 'main' || gconn === true || Date.now() - gChecked < 30000) return;
    gChecked = Date.now();
    try { const g = await getJson('/api/google/status'); gconn = !!(g && g.connected); } catch (e) { gconn = null; }
    document.body.dataset.gconn = gconn ? '1' : '0';
  }
  document.addEventListener('click', (e) => {
    const pill = e.target.closest && e.target.closest('#g-pill');
    if (!pill || !LOGIN || LOGIN.kind === 'main' || !/Connect Google/.test(pill.textContent)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const msg = 'GA4 and Search Console come from the agency Google connection. The master dashboard connects Google once for every dashboard.';
    try { if (window.SEO && window.SEO.toast) window.SEO.toast(msg); else alert(msg); } catch (x) { /* ignore */ }
  }, true);

  /* ---------- Settings menu: Semrush API key for the property in view ---------- */
  // client logins only (their own website); the master manages keys in Client logins and never uses Semrush itself
  const SK = { domain: null, data: null, err: null, msg: null, ok: null, busy: false, draft: '' };
  const semDomain = () => (LOGIN && LOGIN.kind === 'client' ? LOGIN.domains[0] : null);
  function semLoad(d) {
    SK.domain = d; SK.data = null; SK.err = null; SK.msg = null; SK.ok = null; SK.draft = '';
    getJson('/api/session?semkey=' + encodeURIComponent(d)).then((j) => { if (SK.domain === d) { SK.data = j; semPaint(true); } }, (e) => { if (SK.domain === d) { SK.err = e.message; semPaint(true); } });
  }
  function semHtml() {
    const d = SK.domain, j = SK.data;
    let body;
    if (SK.err) body = `<p class="bad">${esc(SK.err)}</p>`;
    else if (!j) body = '<p class="note">Loading…</p>';
    else if (j.group) body = `<p><span class="pill on">Vercel key</span> ${esc(d)} is a Partner Group site and always uses the shared Semrush key set in Vercel.</p>`;
    else {
      const st = j.own ? `<p><span class="pill on">Key saved ••${esc(j.last4 || '')}</span>${j.updated ? ` <span class="note">since ${esc(String(j.updated).slice(0, 10))}</span>` : ''} — Semrush data loads for ${esc(d)}.</p>` : `<p><span class="pill">No key</span> Semrush data does not load for ${esc(d)} until a key is saved.</p>`;
      body = st + (j.canEdit ? `<div class="add"><input id="tn-sem-key" type="password" autocomplete="off" placeholder="${j.own ? 'New Semrush API key' : 'Semrush API key'}" aria-label="Semrush API key for ${esc(d)}" value="${esc(SK.draft)}">
        <button class="pri" data-tns="save" ${SK.busy ? 'disabled' : ''}>${SK.busy ? 'Saving…' : j.own ? 'Replace key' : 'Save key'}</button>${j.own ? `<button data-tns="del" ${SK.busy ? 'disabled' : ''}>Remove key</button>` : ''}</div>
        <p class="note">Semrush → Subscription info → API units → API key. Stored encrypted on the server and never shown again (only the last 4 characters). Used only for ${esc(d)}; API units are charged to that Semrush account.</p>` : '<p class="note">Only the master dashboard or this website’s client login can change the key.</p>');
    }
    return `<div class="so-card span2" id="tn-sem" data-d="${esc(d)}"><h3>Semrush API key</h3><p class="note">For ${esc(d)}</p>${body}${SK.ok ? `<p class="ok">${esc(SK.ok)}</p>` : ''}${SK.msg ? `<p class="bad">${esc(SK.msg)}</p>` : ''}</div>`;
  }
  function semPaint(changed) {
    const X = window.SEO; const work = document.getElementById('so-work');
    const onSettings = !!(LOGIN && X && X.S && X.S.section === 'settings' && work && !gateOpen());
    let el = document.getElementById('tn-sem');
    if (!onSettings) { if (el) el.remove(); return; }
    const d = semDomain(); if (!d) { if (el) el.remove(); return; }
    if (d !== SK.domain) { semLoad(d); changed = true; }
    const head = work.querySelector('.so-sec-head'); if (!head) return;
    if (el && !changed && el.dataset.d === d && el.previousElementSibling === head) return;
    const hadFocus = el && document.activeElement && document.activeElement.id === 'tn-sem-key';
    const tmp = document.createElement('div'); tmp.innerHTML = semHtml(); const n = tmp.firstElementChild;
    if (el) el.remove();
    head.after(n);
    const inp = n.querySelector('#tn-sem-key');
    if (inp) { inp.addEventListener('input', () => { SK.draft = inp.value; }); if (hadFocus) inp.focus(); }
    n.querySelectorAll('[data-tns]').forEach((b) => b.addEventListener('click', () => semAct(b.dataset.tns)));
  }
  async function semAct(a) {
    const d = SK.domain; if (!d || SK.busy) return;
    SK.msg = null; SK.ok = null;
    if (a === 'save' && !SK.draft.trim()) { SK.msg = 'Paste the Semrush API key first.'; return semPaint(true); }
    if (a === 'del' && !confirm('Remove the Semrush key for ' + d + '? Semrush data will stop loading for this website.')) return;
    SK.busy = true; semPaint(true);
    try {
      const j = await getJson('/api/session?' + (a === 'save' ? 'setsemrush' : 'delsemrush') + '=1', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ domain: d, key: a === 'save' ? SK.draft.trim() : undefined }) });
      SK.draft = '';
      SK.data = await getJson('/api/session?semkey=' + encodeURIComponent(d));
      SK.ok = a === 'save' ? (j.message || 'Semrush key saved.') + ' Reload the page to load Semrush data.' : 'Semrush key removed for ' + d + '.';
    } catch (e) { SK.msg = e.message; }
    SK.busy = false; semPaint(true);
  }

  /* ---------- loop ---------- */
  let wasGate = null;
  async function tick() {
    const g = gateOpen();
    if (g !== wasGate) { wasGate = g; if (g) { LOGIN = null; delete document.body.dataset.login; delete document.body.dataset.tenant; } }
    if (g) return;
    if (!LOGIN) await load();
    if (!LOGIN) return;
    if (patch()) { try { window.SEO.render(); } catch (e) { /* ignore */ } }
    keepOnOwn(); badge(); adminButton(); semPaint(false); recheckGoogle();
  }
  new MutationObserver(() => { clearTimeout(tick._t); tick._t = setTimeout(() => { if (LOGIN) { badge(); adminButton(); semPaint(false); } }, 60); }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(tick, 1000); setTimeout(tick, 200);
  window.SEOLOGIN = { get: () => LOGIN, allowed };
})();
