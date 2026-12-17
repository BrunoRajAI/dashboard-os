/* Dashboard OS — Microsoft Clarity panel (added 2026-10-29). Since 2026-10-29 (later) it has no sidebar menu of its own:
   - Connections & settings: a "Microsoft Clarity" card (Partner sites coverage table, token for the site in view,
     Vercel tokens, today's request count) - root <div id="cl-root" data-mode="settings">, inserted by this file;
   - Clarity menu (claritydash.js) → "Data tables" tab: the metric tables and daily history - root data-mode="data".
   Data comes from /api/clarity (Clarity Data Export API, called on the server with the website's own token).
   Clarity limits: last 1-3 days only, up to 3 dimensions per request, 10 requests per website per day, so:
   - saved answers (up to 6 h old) load without using a request; anything new needs a click and says what it costs;
   - every "last 24 hours" overview is kept as a daily snapshot, so a day-by-day history builds up over time.
   Insights are rule-based heuristics (thresholds listed in the panel), not Clarity or industry scores. */
(function () {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
  const login = () => (window.SEOLOGIN && window.SEOLOGIN.get ? window.SEOLOGIN.get() : null);
  const css = `
#cl-root{font:13px/1.5 var(--font-anthropic-sans);color:var(--color-fg);min-width:0}
#cl-root .card{background:var(--color-panel);border:1px solid var(--color-border-line);border-radius:14px;padding:16px;margin-bottom:12px;min-width:0}
#cl-root h3{margin:0 0 4px;font:400 20px var(--font-anthropic-serif)}#cl-root h4{margin:0 0 8px;font-size:13.5px}
#cl-root .sub{color:var(--color-fg-muted);font-size:12.5px;margin:0}
#cl-root .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
#cl-root input,#cl-root select{padding:6px 9px;border:1px solid var(--color-border-line);border-radius:8px;background:var(--color-bg);color:var(--color-fg);font:12.5px var(--font-anthropic-sans);min-width:0;max-width:100%}
#cl-root input[type=password]{flex:1 1 260px}
#cl-root button{padding:7px 12px;border-radius:9px;border:1px solid var(--color-border-line);background:var(--color-panel);color:var(--color-fg);font:600 12.5px var(--font-anthropic-sans);cursor:pointer;transition:background .15s,border-color .15s,transform .1s}
#cl-root button:hover{border-color:var(--color-fg-muted)}#cl-root button:active{transform:scale(.98)}
#cl-root button.pri{background:var(--color-fg);color:var(--color-bg);border-color:var(--color-fg)}#cl-root button:disabled{opacity:.5;cursor:default}
#cl-root .chips{display:flex;gap:6px;flex-wrap:wrap}
#cl-root .chips button{padding:4px 11px;border-radius:999px;font-size:12px}
#cl-root .chips button[aria-pressed=true]{background:var(--color-fg);color:var(--color-bg);border-color:var(--color-fg)}
#cl-root .chips button .dot{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--color-ok);margin-left:6px;vertical-align:middle}
#cl-root .pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px;font-weight:600;border:1px solid currentColor;white-space:nowrap}
#cl-root .live{color:var(--color-ok)}#cl-root .saved{color:#8a6100}#cl-root .bad{color:var(--color-bad)}#cl-root .muted{color:var(--color-fg-muted)}
#cl-root .q{height:6px;border-radius:3px;background:var(--color-border-line);overflow:hidden;margin-top:6px;max-width:320px}
#cl-root .q i{display:block;height:100%;background:var(--color-fg);transition:width .4s ease}
#cl-root .kp{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(160px,100%),1fr));gap:10px}
#cl-root .kp div{border:1px solid var(--color-border-line);border-radius:12px;padding:10px 12px;background:var(--color-bg);animation:cl-in .35s ease both}
#cl-root .kp b{display:block;font:400 23px var(--font-anthropic-serif)}#cl-root .kp span{font-size:11.5px;color:var(--color-fg-muted)}
#cl-root .ins{border-left:3px solid var(--color-border-line);padding:8px 12px;margin:8px 0;border-radius:0 10px 10px 0;background:var(--color-bg)}
#cl-root .ins.p1{border-left-color:var(--color-bad)}#cl-root .ins.p2{border-left-color:#c77a00}#cl-root .ins.p3{border-left-color:var(--color-ok)}
#cl-root .ins p{margin:2px 0;font-size:12.5px}
#cl-root .tw{overflow-x:auto;margin-top:6px;max-width:100%}
#cl-root table{width:100%;border-collapse:collapse;font-size:12px}
#cl-root th,#cl-root td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--color-border-line);vertical-align:top}
#cl-root th{font-weight:600;color:var(--color-fg-muted);font-size:11px;text-transform:uppercase;letter-spacing:.03em;cursor:pointer;white-space:nowrap;user-select:none}
#cl-root td.n,#cl-root th.n{text-align:right;white-space:nowrap}#cl-root td.u{word-break:break-all;min-width:160px}
#cl-root details{margin-top:10px}#cl-root summary{cursor:pointer;font-weight:600}
#cl-root .msg{margin-top:8px;font-size:12.5px}
#cl-root .skel{height:12px;border-radius:6px;background:linear-gradient(90deg,var(--color-border-line),var(--color-bg),var(--color-border-line));background-size:200% 100%;animation:cl-sh 1.2s linear infinite;margin:10px 0}
@keyframes cl-sh{to{background-position:-200% 0}}@keyframes cl-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
#at-root .s-Clarity{color:#0b6fb8;border-color:currentColor}
#cl-set{margin-bottom:14px}#cl-root[data-mode=settings] .card{border:0;border-radius:0;padding:0 0 14px;margin:0 0 14px;border-bottom:1px solid var(--color-border-line);background:none;animation:none}
#cl-root[data-mode=settings] .card:last-child{border-bottom:0;margin-bottom:0;padding-bottom:0}
@media (prefers-reduced-motion:reduce){#cl-root .kp div,#cl-root .skel,#cl-root .q i{animation:none;transition:none}}`;
  const st = document.createElement('style'); st.id = 'cl-css'; st.textContent = css; document.head.appendChild(st);

  /* ---------- property in view ---------- */
  function domain() {
    try {
      const X = window.SEO, S = X.S, P = window.dash && window.dash.params ? window.dash.params() : {};
      const ps = (X.properties && X.properties(S.custom, S.overrides)) || [];
      const p = ps.find((x) => x.pid === S.pid) || ps.find((x) => x.domain === P.domain) || null;
      return String((p && p.domain) || P.domain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
    } catch (e) { return ''; }
  }

  /* ---------- views ---------- */
  const VIEWS = [
    { id: 'overview', label: 'Overview', dims: [] },
    { id: 'pages', label: 'Pages', dims: ['URL'] },
    { id: 'devices', label: 'Devices', dims: ['Device'] },
    { id: 'channels', label: 'Channels', dims: ['Channel'] },
    { id: 'sources', label: 'Source / medium', dims: ['Source', 'Medium'] },
    { id: 'countries', label: 'Countries', dims: ['Country/Region'] },
    { id: 'browsers', label: 'Browsers', dims: ['Browser'] },
    { id: 'os', label: 'Operating systems', dims: ['OS'] },
    { id: 'pagedevice', label: 'Pages × device', dims: ['URL', 'Device'] },
  ];
  const cacheId = (days, dims) => days + '-' + (dims.length ? dims.map((x) => x.replace(/\W/g, '')).join('_') : 'overview');
  const C = { sites: null, sitesErr: null, sitesOpen: true, d: '', status: null, err: null, msg: null, ok: null, days: 1, view: 'overview', data: {}, loading: null, draft: '', hist: null, sort: {}, filter: '', shown: {}, busy: false };

  async function api(qs, opts) {
    const r = await fetch('/api/clarity?' + qs, Object.assign({ credentials: 'same-origin', headers: { 'X-SEOOS-Property': C.d } }, opts || {}));
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'Clarity request failed (' + r.status + ').'); e.code = j.code; e.quota = j.quota; throw e; }
    return j;
  }
  const viewObj = () => VIEWS.find((v) => v.id === C.view) || VIEWS[0];
  const isCached = (days, dims) => !!(C.status && (C.status.cachedViews || []).some((c) => c.id === cacheId(days, dims) && Date.now() - Date.parse(c.at) < (C.status.ttlHours || 6) * 3600e3));
  async function loadStatus() {
    const d = C.d; C.status = null; C.err = null; render();
    try { const j = await api('status=1&domain=' + encodeURIComponent(d)); if (C.d !== d) return; C.status = j; }
    catch (e) { if (C.d !== d) return; C.err = e.message; }
    render();
    if (C.status && C.status.token) { autoload(); loadHist(); }
  }
  const groupish = () => { const l = login(); return !!(l && (l.kind === 'group' || l.kind === 'main')); };
  async function loadSites() {
    if (!groupish()) return;
    try { const r = await fetch('/api/clarity?sites=1', { credentials: 'same-origin' }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); C.sites = j; C.sitesErr = null; }
    catch (e) { C.sitesErr = e.message; }
    render();
  }
  function openSite(d) {
    try {
      const X = window.SEO; const ps = (X.properties && X.properties(X.S.custom, X.S.overrides)) || [];
      const p = ps.find((x) => String(x.domain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '') === d);
      if (!p) { C.msg = d + ' is not in this dashboard’s property list.'; return render(); }
      X.act.select_property(p.pid, { noUndo: true }); X.render();
    } catch (e) { C.msg = 'Could not switch to ' + d + '.'; render(); }
  }
  function sitesCard() {
    if (!groupish()) return '';
    const j = C.sites;
    if (C.sitesErr) return `<div class="card"><p class="msg bad">${esc(C.sitesErr)}</p></div>`;
    if (!j) return '<div class="card"><div class="skel" style="width:40%"></div></div>';
    const live = j.sites.filter((x) => x.token).length;
    const rows = j.sites.map((x) => `<tr${x.domain === C.d ? ' style="font-weight:600"' : ''}><td>${esc(x.domain)}</td><td>${x.token === 'env' ? `<span class="pill live">${x.detected ? 'Matched (Vercel token)' : 'Vercel token'}</span>${x.shared ? ' <span class="muted">shared project</span>' : ''}` : x.token === 'saved' ? '<span class="pill live">Saved token</span>' : '<span class="pill bad">Needs token</span>'}</td><td class="n">${x.token ? esc(x.quota.used + ' / ' + x.quota.limit) : '—'}</td><td>${x.token ? '' : `<code class="muted">CLARITY_TOKEN_${esc(x.domain.toUpperCase().replace(/-/g, '__').replace(/\./g, '_'))}</code>`}</td><td><button data-cl="open" data-d="${esc(x.domain)}" ${x.domain === C.d ? 'disabled' : ''}>Open</button></td></tr>`).join('');
    return `<div class="card"><details ${C.sitesOpen ? 'open' : ''} data-cl-det="sites" style="margin:0"><summary><span style="font:400 17px var(--font-anthropic-serif)">${esc(j.group)} sites in Clarity</span> <span class="muted">· ${live} of ${j.sites.length} connected</span></summary>
      <p class="sub" style="margin-top:6px">Each Clarity project has its own token, so each site shows data only once its project's token is added. To add one: Open the site, paste its token in the box below and Save, or add it in Vercel under the variable name shown and redeploy. Charts and heatmaps are in the Clarity menu.</p>
      ${(j.tokenErrors || []).map((e) => `<p class="msg bad">Vercel token: ${esc(e)}</p>`).join('')}
      <div class="tw"><table><thead><tr><th>Website</th><th>Clarity</th><th class="n">Requests today</th><th>Vercel variable (if adding there)</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></details></div>`;
  }
  async function loadHist() { const d = C.d; try { const j = await api('history=1&domain=' + encodeURIComponent(d)); if (C.d === d) { C.hist = j.snapshots || []; render(); } } catch (e) { /* optional */ } }
  function autoload() { const v = viewObj(); const k = cacheId(C.days, v.dims); if (!C.data[k] && isCached(C.days, v.dims)) load(false); }
  async function load(fresh) {
    const d = C.d, v = viewObj(), k = cacheId(C.days, v.dims);
    C.loading = k; C.msg = null; C.ok = null; render();
    try {
      const j = await api('domain=' + encodeURIComponent(d) + '&days=' + C.days + (v.dims.length ? '&dims=' + encodeURIComponent(v.dims.join(',')) : '') + (fresh ? '&fresh=1' : ''));
      if (C.d !== d) return;
      C.data[k] = j;
      if (C.status && j.quota) C.status.quota = j.quota;
      if (C.status && !j.cached) { C.status.cachedViews = (C.status.cachedViews || []).filter((c) => c.id !== k).concat([{ id: k, at: j.retrievedAt }]); }
      if (C.days === 1 && !v.dims.length && !j.cached) loadHist();
    } catch (e) { if (C.d !== d) return; C.msg = e.message; if (C.status && e.quota) C.status.quota = e.quota; }
    C.loading = null; render();
  }
  async function saveToken(del) {
    const d = C.d;
    if (del && !confirm('Remove the Clarity token for ' + d + '? Clarity data will stop loading for this website.')) return;
    if (!del && !C.draft.trim()) { C.msg = 'Paste the Clarity API token first.'; return render(); }
    C.busy = true; C.msg = null; render();
    try {
      const j = await api(del ? 'deltoken=1' : 'settoken=1', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-SEOOS-Property': d }, body: JSON.stringify({ domain: d, token: del ? undefined : C.draft.trim() }) });
      C.draft = ''; C.ok = del ? 'Clarity token removed for ' + d + '.' : j.message; C.data = {};
      await loadStatus(); loadSites();
    } catch (e) { C.msg = e.message; }
    C.busy = false; render();
  }

  /* ---------- reading metrics ---------- */
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
  const metric = (j, ...names) => (j && j.metrics || []).find((m) => names.includes(norm(m.name)));
  const pick = (row, ...keys) => { if (!row) return null; const ks = Object.keys(row); for (const k of keys) { const hit = ks.find((x) => norm(x) === norm(k)); if (hit != null && typeof row[hit] === 'number') return row[hit]; } return null; };
  const BEHAV = [
    ['deadclickcount', 'Dead clicks', 'Sessions with clicks on elements that did nothing.', 10],
    ['rageclickcount', 'Rage clicks', 'Sessions with rapid repeated clicks in one spot — a sign of frustration.', 2],
    ['quickbackclick', 'Quick backs', 'Sessions where a visitor opened a page and came straight back.', 10],
    ['excessivescroll', 'Excessive scrolling', 'Sessions with scrolling far more than expected, often searching for something.', 5],
    ['scripterrorcount', 'Script errors', 'Sessions with JavaScript errors.', 5],
    ['errorclickcount', 'Error clicks', 'Sessions where a click was followed by a JavaScript error.', 2],
  ];
  const DEF = {
    sessions: 'Sessions Clarity recorded in the window (bots excluded where Clarity reports them separately).',
    bots: 'Sessions Clarity classified as bots.',
    users: 'Distinct users Clarity counted in the window (Clarity calls this distantUserCount).',
    pps: 'Average pages viewed per session.',
    scroll: 'Average scroll depth — how far down pages visitors scrolled, in %.',
    active: 'Average active engagement time per session (seconds) — time with mouse, keyboard or scroll activity.',
    total: 'Average total time per session (seconds), including idle time.',
  };
  function kpis(j) {
    const t = metric(j, 'traffic'); const tr = t && t.rows.length === 1 ? t.rows[0] : null;
    const sc = metric(j, 'scrolldepth'); const scr = sc && sc.rows.length === 1 ? sc.rows[0] : null;
    const en = metric(j, 'engagementtime'); const enr = en && en.rows.length === 1 ? en.rows[0] : null;
    const out = [];
    const add = (label, v, fmt, def) => { if (v != null) out.push({ label, v, fmt, def }); };
    add('Sessions', pick(tr, 'totalSessionCount'), 'n', DEF.sessions);
    add('Bot sessions', pick(tr, 'totalBotSessionCount'), 'n', DEF.bots);
    add('Distinct users', pick(tr, 'distantUserCount', 'distinctUserCount'), 'n', DEF.users);
    add('Pages / session', pick(tr, 'PagesPerSessionPercentage', 'pagesPerSession'), 'd', DEF.pps);
    add('Avg scroll depth', pick(scr, 'averageScrollDepth', 'scrollDepth'), 'p', DEF.scroll);
    add('Active time', pick(enr, 'activeTime'), 's', DEF.active);
    add('Total time', pick(enr, 'totalTime'), 's', DEF.total);
    BEHAV.forEach(([k, label, def]) => { const m = metric(j, k); const r = m && m.rows.length === 1 ? m.rows[0] : null; add(label + ' (sessions %)', pick(r, 'sessionsWithMetricPercentage'), 'p', def); });
    return out;
  }
  const fmtV = (v, f) => (v == null ? '—' : f === 'p' ? nf.format(v) + '%' : f === 's' ? nf.format(Math.round(v)) + ' s' : f === 'd' ? nf.format(v) : nf.format(v));

  /* ---------- insights (rule-based) ---------- */
  const NOUN = { URL: ['page', 'pages'], Device: ['device type', 'device types'], Channel: ['channel', 'channels'], Source: ['source', 'sources'], Medium: ['medium', 'media'], 'Country/Region': ['country', 'countries'], Browser: ['browser', 'browsers'], OS: ['operating system', 'operating systems'], Campaign: ['campaign', 'campaigns'] };
  const noun = (dims, n) => (dims.length === 1 ? NOUN[dims[0]][n > 1 ? 1 : 0] : dims.join(' × ') + (n > 1 ? ' combinations' : ' combination'));
  function insights(j, dims) {
    const out = [];
    BEHAV.forEach(([k, label, def, thr]) => {
      const m = metric(j, k); if (!m || !m.rows.length) return;
      if (!dims.length) {
        const v = pick(m.rows[0], 'sessionsWithMetricPercentage'); const n = pick(m.rows[0], 'subTotal', 'sessionsCount');
        if (v == null || v < thr) return;
        out.push({ p: v >= thr * 2 ? 1 : 2, title: label + ' in ' + nf.format(v) + '% of sessions', ev: (n != null ? nf.format(n) + ' sessions · ' : '') + 'heuristic threshold ' + thr + '%', why: def + ' Possible causes (to check, not confirmed): elements that look clickable but are not, slow or broken interactions, or content visitors cannot find.', act: 'Open Clarity → Recordings filtered by "' + label + '" for this period, watch 5–10 sessions, and list the elements involved.' });
      } else {
        const rows = m.rows.map((r) => ({ r, v: pick(r, 'sessionsWithMetricPercentage'), n: pick(r, 'subTotal', 'sessionsCount') })).filter((x) => x.v != null && x.v >= thr && (x.n == null || x.n >= 5)).sort((a, b) => (b.n || 0) - (a.n || 0)).slice(0, 3);
        if (!rows.length) return;
        const keyOf = (r) => dims.map((dm) => { const kk = Object.keys(r).find((x) => norm(x) === norm(dm)); return kk ? r[kk] : '?'; }).join(' · ');
        out.push({ p: rows.some((x) => x.v >= thr * 2) ? 1 : 2, title: label + ' concentrated in ' + rows.length + ' ' + noun(dims, rows.length), ev: rows.map((x) => keyOf(x.r) + ': ' + nf.format(x.v) + '%' + (x.n != null ? ' of ' + nf.format(x.n) : '')).join('; '), why: def, act: 'Start with the first row: filter Clarity recordings and heatmaps to it and fix the element behind the issue.' });
      }
    });
    if (!dims.length) {
      const t = metric(j, 'traffic'); const r = t && t.rows[0];
      const s = pick(r, 'totalSessionCount'), b = pick(r, 'totalBotSessionCount');
      if (s && b != null && b / (s + b) >= 0.3) out.push({ p: 3, title: 'Bot sessions are ' + nf.format((b / (s + b)) * 100) + '% of all recorded sessions', ev: nf.format(b) + ' bot vs ' + nf.format(s) + ' sessions', why: 'High bot traffic can distort engagement averages elsewhere (GA4 may count some of it).', act: 'Compare with GA4 sessions for the same days before drawing conclusions from Clarity averages.' });
      const sc = metric(j, 'scrolldepth'); const sv = pick(sc && sc.rows[0], 'averageScrollDepth');
      if (sv != null && sv < 35) out.push({ p: 2, title: 'Average scroll depth is ' + nf.format(sv) + '%', ev: 'heuristic threshold 35%', why: 'Most visitors leave before the middle of the page; content and calls to action lower down are rarely seen.', act: 'Check scroll heatmaps of the top landing pages and move the main call to action higher.' });
    }
    return out.sort((a, b) => a.p - b.p);
  }

  /* ---------- tables ---------- */
  const LABEL = { totalSessionCount: 'Sessions', totalBotSessionCount: 'Bot sessions', distantUserCount: 'Users', PagesPerSessionPercentage: 'Pages / session', sessionsWithMetricPercentage: 'Sessions with it %', sessionsWithoutMetricPercentage: 'Sessions without it %', sessionsCount: 'Sessions', subTotal: 'Count', averageScrollDepth: 'Avg scroll %', activeTime: 'Active time (s)', totalTime: 'Total time (s)', pagesViews: 'Page views', visitsCount: 'Visits' };
  const label = (k) => LABEL[k] || k.replace(/([a-z])([A-Z])/g, '$1 $2');
  function cols(m) { const set = []; m.rows.forEach((r) => Object.keys(r).forEach((k) => { if (!set.includes(k)) set.push(k); })); const num = (k) => m.rows.some((r) => typeof r[k] === 'number'); return set.filter((k) => !num(k)).concat(set.filter(num)); }
  function table(m, i) {
    const cs = cols(m); const s = C.sort[i] || {}; const f = C.filter.trim().toLowerCase();
    let rows = m.rows.filter((r) => !f || cs.some((k) => typeof r[k] === 'string' && r[k].toLowerCase().includes(f)));
    if (s.k) rows = rows.slice().sort((a, b) => { const x = a[s.k], y = b[s.k]; const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x == null ? '' : x).localeCompare(String(y == null ? '' : y)); return s.dir === 'asc' ? c : -c; });
    const shown = C.shown[i] || 25;
    const isNum = (k) => m.rows.some((r) => typeof r[k] === 'number');
    const head = cs.map((k) => `<th class="${isNum(k) ? 'n' : ''}" data-cl="sort" data-i="${i}" data-k="${esc(k)}" title="Sort">${esc(label(k))}${s.k === k ? (s.dir === 'asc' ? ' ▲' : ' ▼') : ''}</th>`).join('');
    const body = rows.slice(0, shown).map((r) => '<tr>' + cs.map((k) => { const v = r[k]; return typeof v === 'number' ? `<td class="n">${esc(nf.format(v))}</td>` : `<td class="${/url|page/i.test(k) ? 'u' : ''}">${esc(v == null ? '—' : v)}</td>`; }).join('') + '</tr>').join('');
    return `<details ${i < 2 ? 'open' : ''}><summary>${esc(m.name)} <span class="muted">· ${nf.format(rows.length)} row${rows.length === 1 ? '' : 's'}</span></summary><div class="tw"><table><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${cs.length || 1}" class="muted">No rows.</td></tr>`}</tbody></table></div>${rows.length > shown ? `<button data-cl="more" data-i="${i}" style="margin-top:6px">Show 25 more</button>` : ''}</details>`;
  }
  function csv(j) {
    const lines = [['metric', 'field', 'value', 'row'].join(',')];
    const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    (j.metrics || []).forEach((m) => m.rows.forEach((r, ri) => Object.keys(r).forEach((k) => lines.push([q(m.name), q(k), q(r[k]), ri + 1].join(',')))));
    return lines.join('\n');
  }
  function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }

  /* ---------- render ---------- */
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
  function tokenCard() {
    const s = C.status;
    const src = s.token === 'env' ? `<span class="pill live">Token from Vercel</span> <span class="muted">${esc(s.tokenName || s.envName)}${s.detected ? ' · matched to ' + esc(C.d) + ' by its page URLs' : ''}</span>` : s.token === 'saved' ? `<span class="pill live">Saved token ••${esc(s.last4 || '')}</span> <span class="muted">saved ${esc(when(s.updated))}</span>` : '<span class="pill bad">No token</span>';
    const form = s.canEdit && s.token !== 'env' ? `<div class="row" style="margin-top:10px"><input type="password" id="cl-tok" autocomplete="off" placeholder="${s.token ? 'Paste a new token to replace it' : 'Paste the Clarity API token for ' + esc(C.d)}" aria-label="Clarity API token" value="${esc(C.draft)}"><button class="pri" data-cl="save" ${C.busy ? 'disabled' : ''}>Save token</button>${s.token === 'saved' ? `<button data-cl="del" ${C.busy ? 'disabled' : ''}>Remove</button>` : ''}</div>` : '';
    const help = !s.token ? `<p class="sub" style="margin-top:8px">In Clarity, open the project for ${esc(C.d)} → Settings → Data Export → Generate new API token (project admins only). ${s.canEdit ? 'Paste it here, or set ' : 'Ask the master dashboard to add it, or set '}<code>${esc(s.envName)}</code> in Vercel → Settings → Environment Variables and redeploy. Each Clarity project has its own token, so each website needs its own.</p>` : '';
    const q = s.quota || { used: 0, limit: 10 };
    const vt = (s.vercelTokens || []).length ? `<details style="margin-top:10px"><summary class="muted" style="font-weight:400">Clarity tokens in Vercel (${s.vercelTokens.length})</summary><div class="tw"><table><thead><tr><th>Variable</th><th>Website</th><th>Status</th></tr></thead><tbody>${s.vercelTokens.map((t) => `<tr><td><code>${esc(t.name)}</code></td><td>${esc(t.domain || '—')}</td><td class="${t.error ? 'bad' : 'live'}">${t.error ? esc(t.error) : t.domain ? 'Matched' + (t.share != null ? ' (' + esc(t.share) + '% of sessions on this site)' : '') : 'Not checked yet'}</td></tr>`).join('')}</tbody></table></div><p class="sub">Tokens without CLARITY_DOMAIN are matched to a website from the pages Clarity reports (1 request, once). Add more as CLARITY_API_TOKEN_2, CLARITY_API_TOKEN_3, …</p></details>` : '';
    const shared = (s.projectDomains || []).length > 1 ? `<p class="msg saved">This Clarity project tracks several websites (${esc(s.projectDomains.join(', '))}). Overview numbers cover the whole project, not only ${esc(C.d)}; use the Pages view to see each site's pages separately.</p>` : '';
    return `<div class="card"><div class="row" style="justify-content:space-between"><div><h3>Microsoft Clarity</h3><p class="sub">${esc(C.d)} · how visitors behave on the site: sessions, scroll, engagement, frustration signals.</p></div><div>${src}</div></div>${shared}${form}${help}${vt}
      ${s.token ? `<div style="margin-top:10px"><span class="muted">Clarity requests used today by this dashboard: <b>${q.used} of ${q.limit}</b> · resets ${esc(when(q.resetsAt))} (UTC midnight)</span><div class="q"><i style="width:${Math.min(100, (q.used / q.limit) * 100)}%"></i></div></div>` : ''}
      ${!s.storage ? '<p class="msg bad">Blob storage is not connected, so answers cannot be saved and every view uses a request.</p>' : ''}</div>`;
  }
  function dataCard() {
    const v = viewObj(); const k = cacheId(C.days, v.dims); const j = C.data[k];
    const left = C.status.quota ? C.status.quota.left : 10;
    const days = [1, 2, 3].map((n) => `<button data-cl="days" data-n="${n}" aria-pressed="${C.days === n}">Last ${n * 24} h</button>`).join('');
    const views = VIEWS.map((x) => `<button data-cl="view" data-v="${x.id}" aria-pressed="${C.view === x.id}">${esc(x.label)}${isCached(C.days, x.dims) || C.data[cacheId(C.days, x.dims)] ? '<span class="dot" title="Saved answer available — no request needed"></span>' : ''}</button>`).join('');
    let bodyH = '';
    if (C.loading === k) bodyH = '<div class="skel"></div><div class="skel" style="width:70%"></div><div class="skel" style="width:85%"></div>';
    else if (!j) bodyH = `<div style="padding:18px 0"><p class="sub">${isCached(C.days, v.dims) ? 'A saved answer is available.' : 'Not loaded yet. Loading this view uses 1 of the ' + left + ' Clarity requests left today for this website.'}</p><button class="pri" data-cl="load" style="margin-top:8px" ${left <= 0 && !isCached(C.days, v.dims) ? 'disabled' : ''}>Load ${esc(v.label.toLowerCase())}</button></div>`;
    else {
      const badge = j.cached ? `<span class="pill saved">${j.stale ? 'Last saved answer' : 'Saved answer'} · ${esc(when(j.retrievedAt))}</span>` : `<span class="pill live">Live from Clarity · ${esc(when(j.retrievedAt))}</span>`;
      const ks = v.dims.length ? [] : kpis(j);
      const ins = insights(j, v.dims);
      bodyH = `<div class="row" style="justify-content:space-between;margin:10px 0">${badge}<div class="row"><button data-cl="csv">Export CSV</button><button data-cl="fresh" ${left <= 0 ? 'disabled' : ''} title="Uses 1 Clarity request">Refresh from Clarity</button></div></div>
        ${j.note ? `<p class="msg saved">${esc(j.note)}</p>` : ''}
        <p class="sub">Window: last ${C.days * 24} hours before ${esc(when(j.retrievedAt))} (Clarity reports rolling hours in UTC, not calendar days).${v.dims.length ? ' Broken down by ' + esc(v.dims.join(' × ')) + '.' : ''} URL query strings are removed for privacy.</p>
        ${ks.length ? `<div class="kp" style="margin-top:10px">${ks.map((x) => `<div title="${esc(x.def)}"><span>${esc(x.label)}</span><b>${esc(fmtV(x.v, x.fmt))}</b></div>`).join('')}</div>` : ''}
        <h4 style="margin-top:14px">What stands out</h4>${ins.length ? ins.map((x) => `<div class="ins p${x.p}"><b>${esc(x.title)}</b><p><span class="muted">Evidence:</span> ${esc(x.ev)}</p><p><span class="muted">Why it matters:</span> ${esc(x.why)}</p><p><span class="muted">Next step:</span> ${esc(x.act)}</p><p class="muted">Priority ${x.p === 1 ? 'high' : x.p === 2 ? 'medium' : 'low'} · rule-based, not a Clarity score</p></div>`).join('') : '<p class="sub">Nothing crosses the alert thresholds in this view.</p>'}
        <details><summary class="muted" style="font-weight:400">Thresholds used</summary><p class="sub">Dashboard heuristics (not Clarity or industry standards): ${BEHAV.map((b) => esc(b[1]) + ' ≥ ' + b[3] + '%').join(', ')} of sessions; scroll depth &lt; 35%; bots ≥ 30% of recorded sessions. Breakdown rows need at least 5 sessions. Priority is high at twice the threshold.</p></details>
        <div class="row" style="margin-top:14px;justify-content:space-between"><h4 style="margin:0">All metrics</h4><input type="search" id="cl-f" placeholder="Filter rows…" value="${esc(C.filter)}" aria-label="Filter rows"></div>
        ${(j.metrics || []).map((m, i) => table(m, i)).join('') || '<p class="sub">Clarity returned no metrics for this window.</p>'}`;
    }
    return `<div class="card"><div class="row" style="justify-content:space-between"><div class="chips" role="group" aria-label="Window">${days}</div></div><div class="chips" role="group" aria-label="View" style="margin-top:10px">${views}</div>${C.msg ? `<p class="msg bad" role="alert">${esc(C.msg)}</p>` : ''}${C.ok ? `<p class="msg live">${esc(C.ok)}</p>` : ''}${bodyH}</div>`;
  }
  function histCard() {
    const h = C.hist || [];
    const rows = h.slice().reverse().map((x) => { const j = { metrics: x.metrics }; const k = Object.fromEntries(kpis(j).map((y) => [y.label, y])); const g = (l) => (k[l] ? fmtV(k[l].v, k[l].fmt) : '—'); return `<tr><td>${esc(x.day)}</td><td class="muted">${esc(when(x.at))}</td><td class="n">${g('Sessions')}</td><td class="n">${g('Distinct users')}</td><td class="n">${g('Avg scroll depth')}</td><td class="n">${g('Active time')}</td><td class="n">${g('Dead clicks (sessions %)')}</td><td class="n">${g('Rage clicks (sessions %)')}</td><td class="n">${g('Quick backs (sessions %)')}</td></tr>`; }).join('');
    return `<div class="card"><h4>Daily history (saved snapshots)</h4><p class="sub">Clarity only keeps the last 3 days in its API. Each time the "Last 24 h" overview is loaded from Clarity, the dashboard keeps it, so this table grows by one row per day. Each row covers the 24 hours before its time.</p>${rows ? `<div class="tw"><table><thead><tr><th>Day (UTC)</th><th>Fetched</th><th class="n">Sessions</th><th class="n">Users</th><th class="n">Scroll</th><th class="n">Active time</th><th class="n">Dead clicks</th><th class="n">Rage clicks</th><th class="n">Quick backs</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="sub" style="margin-top:8px">No snapshots yet.</p>'}</div>`;
  }
  function render() {
    const root = document.getElementById('cl-root'); if (!root) return;
    const mode = root.dataset.mode || 'settings';
    const focus = document.activeElement && document.activeElement.id; const pos = focus && document.activeElement.selectionStart;
    let h;
    if (!C.d) h = '<div class="card"><p class="sub">Choose a website first.</p></div>';
    else if (C.err) h = `<div class="card"><h3>Microsoft Clarity</h3><p class="msg bad">${esc(C.err)}</p><button data-cl="retry">Try again</button></div>`;
    else if (!C.status) h = '<div class="card"><div class="skel"></div><div class="skel" style="width:60%"></div></div>';
    else if (mode === 'settings') h = sitesCard() + tokenCard();
    else h = C.status.token ? dataCard() + histCard() : '<div class="card"><p class="sub">No Clarity token for ' + esc(C.d) + ' yet. Add it in Connections &amp; settings → Microsoft Clarity.</p></div>';
    root.innerHTML = h;
    if (focus) { const el = document.getElementById(focus); if (el) { el.focus(); try { if (pos != null) el.setSelectionRange(pos, pos); } catch (e) { /* not text */ } } }
  }
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest && ev.target.closest('#cl-root [data-cl]'); if (!b) return;
    const a = b.dataset.cl;
    if (a === 'save') saveToken(false);
    else if (a === 'del') saveToken(true);
    else if (a === 'retry') loadStatus();
    else if (a === 'open') openSite(b.dataset.d);
    else if (a === 'days') { C.days = Number(b.dataset.n); C.msg = null; render(); autoload(); }
    else if (a === 'view') { C.view = b.dataset.v; C.msg = null; C.sort = {}; C.shown = {}; render(); autoload(); }
    else if (a === 'load') load(false);
    else if (a === 'fresh') { if (confirm('Load fresh data from Clarity? This uses 1 of the ' + ((C.status.quota || {}).left) + ' requests left today for ' + C.d + '.')) load(true); }
    else if (a === 'csv') { const v = viewObj(); const j = C.data[cacheId(C.days, v.dims)]; if (j) download('clarity-' + C.d + '-' + C.days * 24 + 'h-' + v.id + '-' + String(j.retrievedAt).slice(0, 10) + '.csv', csv(j), 'text/csv'); }
    else if (a === 'more') { const i = b.dataset.i; C.shown[i] = (C.shown[i] || 25) + 25; render(); }
    else if (a === 'sort') { const i = b.dataset.i, k = b.dataset.k; const s = C.sort[i] || {}; C.sort[i] = { k, dir: s.k === k && s.dir === 'desc' ? 'asc' : 'desc' }; render(); }
  });
  document.addEventListener('toggle', (ev) => { if (ev.target && ev.target.dataset && ev.target.dataset.clDet === 'sites') C.sitesOpen = ev.target.open; }, true);
  document.addEventListener('input', (ev) => {
    if (ev.target && ev.target.id === 'cl-tok') C.draft = ev.target.value;
    else if (ev.target && ev.target.id === 'cl-f') { C.filter = ev.target.value; C.shown = {}; render(); }
  });

  /* ---------- mount points: Connections & settings card, and the Clarity menu's "Data tables" tab ---------- */
  function mountSettings() {
    const X = window.SEO; const work = document.getElementById('so-work');
    if (!X || !X.S || X.S.section !== 'settings' || !work || !login()) return;
    if (document.getElementById('cl-set')) return;
    const head = work.querySelector('.so-sec-head'); if (!head) return;
    const box = document.createElement('div'); box.className = 'so-card span2'; box.id = 'cl-set';
    box.innerHTML = '<div id="cl-root" data-mode="settings"></div>';
    const after = document.getElementById('tn-sem'); (after && after.parentNode === head.parentNode ? after : head).after(box);
    C.mode = null;
  }
  function tick() {
    if (!window.SEO || !login()) return;
    mountSettings();
    const root = document.getElementById('cl-root'); if (!root) return;
    const d = domain();
    if (d !== C.d) { C.d = d; C.data = {}; C.hist = null; C.msg = null; C.ok = null; C.draft = ''; C.filter = ''; if (d) loadStatus(); else render(); return; }
    if (!C.sites && !C.sitesErr && !C.sitesLoading && groupish() && root.dataset.mode === 'settings') { C.sitesLoading = true; loadSites(); }
    if (!root.firstChild || C.mode !== root.dataset.mode) { C.mode = root.dataset.mode; render(); if (root.dataset.mode === 'data' && C.status && C.status.token) { autoload(); if (!C.hist) loadHist(); } }
  }
  let tm = 0;
  const inShell = (m) => { const n = m.target; return !!(n && n.closest && (n.closest('#so-work') || n.closest('#so-nav')) && !n.closest('#cl-root')); };
  new MutationObserver((ms) => { if (ms.some(inShell)) { try { tick(); } catch (e) { /* next tick */ } } clearTimeout(tm); tm = setTimeout(tick, 80); }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(tick, 1000);
  window.SEOCLARITY = { kpis, insights, csv, cacheId, VIEWS, state: C, render, tick };
})();
