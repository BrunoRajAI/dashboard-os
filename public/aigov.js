/* Dashboard OS — AI governance in the page (added 2026-10-27). Loads after tenant.js; the rules live on the server
   (api/_router.js), this file only shows them:
   - every dashboard: when the server answers an AI request with "approval_required", a dialog shows the model, the
     estimated cost and why; Approve re-sends the same request with the signed approval token, Cancel stops it;
   - master dashboard: "AI models & usage" panel (property menu) — OpenRouter key (stored encrypted on the server, only
     the last 4 characters shown), data policy, routing tiers with live prices, approval threshold, monthly budgets per
     dashboard, and this month's usage, tokens, cost and routing decisions (CSV export). */
(function () {
  'use strict';
  const css = `
#ai-ap{position:fixed;inset:0;z-index:1102;display:grid;place-items:center;background:color-mix(in srgb,var(--color-bg) 65%,transparent);backdrop-filter:blur(3px);padding:16px}
#ai-ap .bx{width:min(460px,100%);background:var(--color-panel);border:1px solid var(--color-border-line);border-radius:14px;padding:20px;box-shadow:var(--cds-shadow-popover);font:13px/1.5 var(--font-anthropic-sans);color:var(--color-fg)}
#ai-ap h3{margin:0 0 6px;font:600 16px var(--font-anthropic-sans)}#ai-ap p{margin:6px 0;color:var(--color-fg-muted)}
#ai-ap dl{display:grid;grid-template-columns:110px 1fr;gap:4px 10px;margin:10px 0;font-size:12.5px}#ai-ap dt{color:var(--color-fg-muted)}#ai-ap dd{margin:0;word-break:break-word}
#ai-ap .row,#ai-panel .row{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;align-items:center}
#ai-ap button,#ai-panel button{padding:7px 12px;border-radius:9px;border:1px solid var(--color-border-line);background:var(--color-panel);color:var(--color-fg);font:600 12.5px var(--font-anthropic-sans);cursor:pointer}
#ai-ap button.pri,#ai-panel button.pri{background:var(--color-fg);color:var(--color-bg);border-color:var(--color-fg)}
#ai-panel button:disabled{opacity:.55;cursor:default}
.ai-admin{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;box-sizing:border-box;margin:0 0 6px;padding:9px 12px;border:1px solid var(--color-border-line);border-radius:10px;background:var(--color-panel);color:var(--color-fg);font:600 13px var(--font-anthropic-sans);cursor:pointer;text-align:left}
.ai-admin:hover{border-color:var(--color-fg-muted);background:var(--color-bg)}.ai-admin small{font-weight:400;color:var(--color-fg-muted);font-size:11.5px}
#ai-panel{position:fixed;inset:0;z-index:1101;display:grid;place-items:center;background:color-mix(in srgb,var(--color-bg) 70%,transparent);backdrop-filter:blur(4px);padding:16px}
#ai-panel .tp{width:min(980px,100%);max-height:calc(100vh - 32px);overflow:auto;background:var(--color-panel);border:1px solid var(--color-border-line);border-radius:16px;padding:22px;box-shadow:var(--cds-shadow-popover);font:13px/1.5 var(--font-anthropic-sans);color:var(--color-fg)}
#ai-panel h2{margin:0 0 4px;font:400 22px var(--font-anthropic-serif)}#ai-panel h3{margin:20px 0 6px;font:600 14px var(--font-anthropic-sans)}
#ai-panel p{margin:6px 0;color:var(--color-fg-muted);font-size:12.5px}
#ai-panel .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-top:8px}
#ai-panel .kpi{border:1px solid var(--color-border-line);border-radius:12px;padding:10px 12px;background:var(--color-bg)}#ai-panel .kpi b{display:block;font:400 20px var(--font-anthropic-serif)}#ai-panel .kpi span{font-size:11.5px;color:var(--color-fg-muted)}
#ai-panel .box{border:1px solid var(--color-border-line);border-radius:12px;padding:12px;background:var(--color-bg);margin-top:8px}
#ai-panel input[type=text],#ai-panel input[type=password],#ai-panel input[type=number],#ai-panel select{padding:6px 9px;border:1px solid var(--color-border-line);border-radius:8px;background:var(--color-panel);color:var(--color-fg);font:12.5px var(--font-anthropic-sans)}
#ai-panel input[type=number]{width:90px}#ai-panel select{max-width:280px}
#ai-panel .tw{overflow-x:auto;margin-top:6px}#ai-panel table{width:100%;border-collapse:collapse;font-size:12px}
#ai-panel th,#ai-panel td{text-align:left;padding:6px 7px;border-bottom:1px solid var(--color-border-line);vertical-align:top}#ai-panel th{font-weight:600;color:var(--color-fg-muted);font-size:11px;text-transform:uppercase;letter-spacing:.03em}
#ai-panel td.n,#ai-panel th.n{text-align:right;white-space:nowrap}
#ai-panel .pill{display:inline-block;padding:1px 7px;border-radius:999px;font-size:10.5px;font-weight:600;border:1px solid var(--color-border-line);margin-right:3px}
#ai-panel .pill.on{color:var(--color-ok);border-color:currentColor}#ai-panel .pill.warn{color:var(--color-warn);border-color:currentColor}#ai-panel .pill.bad{color:var(--color-bad);border-color:currentColor}
#ai-panel .ok{color:var(--color-ok)}#ai-panel .bad{color:var(--color-bad)}#ai-panel .muted{color:var(--color-fg-muted)}
#ai-panel .tier{display:grid;grid-template-columns:90px 1fr;gap:8px;align-items:center;margin:6px 0}#ai-panel .tier .sels{display:flex;gap:6px;flex-wrap:wrap}
#ai-panel .bar{height:6px;border-radius:4px;background:var(--color-border-line);overflow:hidden;min-width:80px}#ai-panel .bar i{display:block;height:100%;background:var(--color-fg)}
#ai-panel.inline{position:static;display:block;inset:auto;z-index:auto;background:none;backdrop-filter:none;padding:0}
#ai-panel.inline .tp{width:auto;max-height:none;overflow:visible;box-shadow:none}#ai-panel.inline .tp>h2:first-child{display:none}
@media (max-width:640px){#ai-panel .tier{grid-template-columns:1fr}#ai-panel select{max-width:100%}}`;
  const st = document.createElement('style'); st.id = 'ai-css'; st.textContent = css; document.head.appendChild(st);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const usd = (v, d) => (v == null || isNaN(v) ? '—' : '$' + Number(v).toFixed(d == null ? 2 : d));
  const num = (v) => (v == null || isNaN(v) ? '—' : new Intl.NumberFormat('en-US').format(Math.round(v)));
  const login = () => (window.SEOLOGIN && window.SEOLOGIN.get ? window.SEOLOGIN.get() : null);
  const isMaster = () => { const l = login(); return !!(l && l.kind === 'main'); };

  /* ---------- approvals on every dashboard ---------- */
  function askApproval(a) {
    return new Promise((resolve) => {
      const old = document.getElementById('ai-ap'); if (old) old.remove();
      const el = document.createElement('div'); el.id = 'ai-ap'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'ai-ap-h');
      el.innerHTML = `<div class="bx"><h3 id="ai-ap-h">Approve this AI request?</h3><p>It is larger than the approval limit set in the master dashboard.</p>
        <dl><dt>Model</dt><dd>${esc(a.model)} <span class="muted">(${esc(a.tier)})</span></dd><dt>Estimated cost</dt><dd>${usd(a.estimate_usd, 3)} <span class="muted">limit ${usd(a.limit_usd, 2)}</span></dd><dt>Why this model</dt><dd>${esc(a.reason)}</dd></dl>
        <div class="row" style="justify-content:flex-end"><button data-x="no">Cancel</button><button class="pri" data-x="yes">Approve and run</button></div></div>`;
      const done = (v) => { el.remove(); document.removeEventListener('keydown', kd); resolve(v); };
      const kd = (e) => { if (e.key === 'Escape') done(false); };
      el.addEventListener('click', (e) => { const b = e.target.closest('[data-x]'); if (b) done(b.dataset.x === 'yes'); else if (e.target === el) done(false); });
      document.addEventListener('keydown', kd); document.body.appendChild(el);
      const y = el.querySelector('[data-x=yes]'); if (y) y.focus();
    });
  }
  if (!window.fetch._aigov) {
    const of = window.fetch;
    const f = async function (url, opts) {
      const u = typeof url === 'string' ? url : url && url.url;
      const ai = u && opts && String(opts.method || 'GET').toUpperCase() === 'POST' && (/^\/api\/ai(\?|$)/.test(u) || /^\/api\/settings\?llm=/.test(u));
      const r = await of.apply(this, arguments);
      if (!ai || r.status !== 409) return r;
      let j = null; try { j = await r.clone().json(); } catch (e) { return r; }
      if (!j || j.code !== 'approval_required' || !j.approval) return r;
      const ok = await askApproval(j.approval);
      if (!ok) return new Response(JSON.stringify({ error: 'AI request not approved.', code: 'approval_declined' }), { status: 409, headers: { 'Content-Type': 'application/json' } });
      const o = Object.assign({}, opts); const h = new Headers((opts && opts.headers) || {}); h.set('X-AI-Approval', j.approval.token); o.headers = h;
      return of.call(this, url, o);
    };
    f._aigov = true; f._llm = window.fetch._llm; f._tnSem = window.fetch._tnSem; window.fetch = f;
  }

  /* ---------- master: AI models & usage ---------- */
  async function getJson(url, opts) {
    const r = await fetch(url, Object.assign({ credentials: 'same-origin' }, opts || {}));
    let j = null; try { j = await r.json(); } catch (e) { /* ignore */ }
    if (!r.ok) { const e = new Error((j && j.error) || 'Request failed (' + r.status + ')'); e.status = r.status; throw e; }
    return j;
  }
  const post = (q, b) => getJson('/api/settings?ai=' + q, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) });
  // Since 2026-10-27 "AI models & usage" is its own sidebar menu on the master dashboard (adminmenus.js mounts the
  // panel inline through window.SEOAI.mount); the property menu no longer carries a button for it.
  function adminButton() {
    return;
    const pop = document.getElementById('so-prop-pop'); if (!pop || pop.querySelector('.ai-admin')) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'ai-admin';
    b.innerHTML = '<span>AI models &amp; usage</span><small>Routing, keys, budgets →</small>';
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openPanel(); });
    const anchor = pop.querySelector('.tn-admin') || pop.querySelector('#so-prop-q');
    if (anchor && anchor.parentNode === pop) anchor.after(b); else pop.insertBefore(b, pop.firstChild);
  }
  const P = { open: false, st: null, use: null, cat: null, clients: null, err: null, msg: null, ok: null, busy: false, edit: null };
  const TL = { economy: 'Economy', standard: 'Standard', premium: 'Premium' };
  const MODE = { summary: 'Reading cards', chat: 'Assistant chat', agent: 'Assistant agent', tasks: 'Opportunities agent', draft: 'Copy drafts', competitor: 'Competitor plan', route: 'Claude router' };
  function dashName(k) {
    if (k === 'master') return 'Master dashboard';
    if (/^group:/.test(k)) { const c = P.clients; return 'Client group' + (c && c.groupName ? ' · ' + c.groupName : ''); }
    if (/^client:/.test(k)) return 'Client · ' + k.slice(7);
    return k;
  }
  async function load() {
    P.err = null;
    try {
      const [s, u, c] = await Promise.all([getJson('/api/settings?ai=status'), getJson('/api/settings?ai=usage'), getJson('/api/settings?ai=catalog').catch(() => ({ models: [] }))]);
      P.st = s; P.use = u; P.cat = c.models || [];
      P.edit = { tiers: JSON.parse(JSON.stringify(s.tiers)), approvalUsd: s.config.approvalUsd, defaultBudgetUsd: s.config.defaultBudgetUsd, budgets: Object.assign({}, s.config.budgets), zdr: s.config.zdr, claudeRouter: s.config.claudeRouter };
      getJson('/api/session?clients=1').then((j) => { P.clients = j; render(); }).catch(() => {});
    } catch (e) { P.err = e.message; }
    render();
  }
  function openPanel() { P.open = true; P.st = null; P.msg = null; P.ok = null; render(); load(); }
  function closePanel() { if (P.inline) return; P.open = false; const el = document.getElementById('ai-panel'); if (el) el.remove(); }
  function dashboards() {
    const keys = new Set(['master']);
    Object.keys((P.use && P.use.tenants) || {}).forEach((k) => keys.add(k));
    Object.keys((P.edit && P.edit.budgets) || {}).forEach((k) => keys.add(k));
    const c = P.clients; if (c && c.clients) { if (c.groupSet) keys.add('group:partner'); c.clients.filter((r) => r.login === 'dashboard' || r.login === 'vercel').forEach((r) => keys.add('client:' + r.domain)); }
    return [...keys];
  }
  function modelOpt(id, sel) { const m = (P.cat || []).find((x) => x.id === id); return `<option value="${esc(id)}" ${id === sel ? 'selected' : ''}>${esc(id)}${m ? ' — $' + m.inPerM + ' / $' + m.outPerM + ' per 1M' : ''}</option>`; }
  function tierRow(k) {
    const cur = (P.edit.tiers[k] || []);
    const ids = (P.cat || []).map((m) => m.id); cur.forEach((id) => { if (!ids.includes(id)) ids.unshift(id); });
    const sels = [0, 1, 2].map((i) => `<select data-tier="${k}" data-i="${i}" aria-label="${TL[k]} model ${i + 1}"><option value="">${i ? '(no fallback)' : '(choose)'}</option>${ids.filter((id) => k !== 'premium' || i > 0 || /^anthropic\//.test(id)).map((id) => modelOpt(id, cur[i])).join('')}</select>`).join('');
    return `<div class="tier"><b>${TL[k]}</b><div class="sels">${sels}</div></div>`;
  }
  function render() {
    if (!P.open) return;
    let el = document.getElementById('ai-panel');
    if (!el && P.inline) { P.open = false; return; } // the sidebar menu was left
    if (!el) { el = document.createElement('div'); el.id = 'ai-panel'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'ai-h'); document.body.appendChild(el); el.addEventListener('click', (e) => { if (e.target === el) closePanel(); }); }
    const s = P.st, u = P.use, ed = P.edit;
    let body = '';
    if (P.err) body = `<p class="bad">${esc(P.err)}</p>`;
    else if (!s) body = '<p>Loading…</p>';
    else {
      const T = u.tenants || {}; const tot = Object.values(T).reduce((a, t) => ({ calls: a.calls + (t.calls || 0), in: a.in + (t.in || 0), out: a.out + (t.out || 0), cached: a.cached + (t.cached || 0), cost: a.cost + (t.cost || 0) }), { calls: 0, in: 0, out: 0, cached: 0, cost: 0 });
      const models = {}; Object.values(T).forEach((t) => Object.entries(t.models || {}).forEach(([m, v]) => { const x = models[m] = models[m] || { calls: 0, in: 0, out: 0, cost: 0 }; x.calls += v.calls; x.in += v.in; x.out += v.out; x.cost += v.cost; }));
      const provider = s.provider === 'openrouter' ? '<span class="pill on">OpenRouter</span>' : s.provider === 'anthropic-direct' ? '<span class="pill warn">Direct Claude only</span>' : '<span class="pill bad">No provider</span>';
      body = `
      <div class="grid"><div class="kpi"><b>${usd(tot.cost)}</b><span>AI cost this month (${esc(u.month)})</span></div><div class="kpi"><b>${num(tot.calls)}</b><span>AI requests</span></div><div class="kpi"><b>${num(tot.in)}</b><span>Input tokens (${num(tot.cached)} from cache)</span></div><div class="kpi"><b>${num(tot.out)}</b><span>Output tokens</span></div></div>
      <h3>Provider and key ${provider}</h3>
      <p>Every dashboard calls AI through this server only; the key never reaches a browser. ${s.directFallback ? 'If OpenRouter fails, requests fall back to the direct Claude API.' : '<span class="bad">No direct Claude fallback (ANTHROPIC_API_KEY is not set).</span>'}</p>
      <div class="box">${s.key.set ? `<span class="pill on">Key saved</span> ${s.key.source === 'vercel' ? 'from Vercel (OPENROUTER_API_KEY)' : '••' + esc(s.key.last4) + (s.key.updated ? ' <span class="muted">since ' + esc(String(s.key.updated).slice(0, 10)) + '</span>' : '')}` : '<span class="pill warn">No OpenRouter key</span> AI uses the direct Claude API until a key is saved.'}
        ${s.key.source === 'vercel' ? '' : `<div class="row"><input id="ai-key" type="password" autocomplete="off" placeholder="${s.key.set ? 'New OpenRouter key (sk-or-…)' : 'OpenRouter API key (sk-or-…)'}" aria-label="OpenRouter API key" style="width:300px"><button class="pri" data-ai="savekey" ${P.busy ? 'disabled' : ''}>${s.key.set ? 'Replace key' : 'Save key'}</button>${s.key.set ? '<button data-ai="delkey">Remove key</button>' : ''}</div><p>The key is checked with OpenRouter, stored encrypted, and only its last 4 characters are ever shown.</p>`}</div>
      <h3>Data policy</h3>
      <div class="box"><span class="pill on">Always on</span> Only OpenRouter providers that do not collect or train on prompts (data_collection: deny).<div class="row"><label><input type="checkbox" id="ai-zdr" ${ed.zdr ? 'checked' : ''}> Zero data retention endpoints only (stricter; fewer models)</label></div></div>
      <h3>Routing</h3>
      <p>Claude orchestrates: each task gets a tier, then the cheapest capable model in it (context size, tool support, price); the other models are fallbacks, and a failed answer is escalated one tier up to Claude. Reading cards → Economy; Opportunities agent and copy drafts → Standard; Competitor plan and Assistant agent → Premium (Claude); chat by question type, with ambiguous questions classified by Claude.</p>
      <div class="box">${['economy', 'standard', 'premium'].map(tierRow).join('')}
        <div class="row"><label><input type="checkbox" id="ai-router" ${ed.claudeRouter ? 'checked' : ''}> Let Claude classify ambiguous chat questions (a few tokens each)</label></div>
        <p>${s.config.custom ? 'Custom tiers are saved.' : 'Automatic tiers: chosen from OpenRouter\'s live model list (newest Claude Sonnet / Haiku, cheapest capable fast models).'} Premium must start with a Claude model. Output limits per task: ${Object.entries(s.policy.caps).filter(([k]) => k !== 'route').map(([k, v]) => esc(MODE[k] || k) + ' ' + v).join(' · ')} tokens.</p>
        <div class="row"><button class="pri" data-ai="savetiers">Save routing</button>${s.config.custom ? '<button data-ai="autotiers">Back to automatic</button>' : ''}</div></div>
      <h3>Budgets and approvals</h3>
      <div class="box"><div class="row"><label>Ask for approval when one request is estimated above $ <input type="number" id="ai-appr" min="0.01" max="50" step="0.01" value="${esc(ed.approvalUsd)}"></label><label>Default monthly budget per dashboard $ <input type="number" id="ai-defb" min="0" max="10000" step="1" value="${esc(ed.defaultBudgetUsd)}"></label></div>
        <div class="tw"><table><thead><tr><th>Dashboard</th><th class="n">Used</th><th>Of budget</th><th class="n">Monthly budget $</th></tr></thead><tbody>
        ${dashboards().map((k) => { const used = (T[k] && T[k].cost) || 0; const lim = ed.budgets[k] != null ? ed.budgets[k] : ed.defaultBudgetUsd; const pct = lim > 0 ? Math.min(100, used / lim * 100) : 100; return `<tr><td>${esc(dashName(k))}</td><td class="n">${usd(used)}</td><td><div class="bar" title="${pct.toFixed(0)}%"><i style="width:${pct.toFixed(1)}%"></i></div></td><td class="n"><input type="number" min="0" max="10000" step="1" data-budget="${esc(k)}" value="${ed.budgets[k] != null ? esc(ed.budgets[k]) : ''}" placeholder="${esc(ed.defaultBudgetUsd)}" aria-label="Budget for ${esc(dashName(k))}"></td></tr>`; }).join('')}
        </tbody></table></div><p>Empty = default budget. At the budget, AI stops for that dashboard with a clear message until next month or until you raise it. 0 turns AI off for that dashboard.</p>
        <div class="row"><button class="pri" data-ai="savebudgets">Save budgets and approval limit</button></div></div>
      <h3>Usage this month</h3>
      <div class="tw"><table><thead><tr><th>Dashboard</th><th class="n">Requests</th><th class="n">Input</th><th class="n">Cached</th><th class="n">Output</th><th class="n">Cost</th><th>By task</th></tr></thead><tbody>
        ${Object.entries(T).sort((a, b) => b[1].cost - a[1].cost).map(([k, t]) => `<tr><td>${esc(dashName(k))}</td><td class="n">${num(t.calls)}</td><td class="n">${num(t.in)}</td><td class="n">${num(t.cached)}</td><td class="n">${num(t.out)}</td><td class="n">${usd(t.cost, 3)}</td><td>${Object.entries(t.modes || {}).map(([m, v]) => esc(MODE[m] || m) + ' ' + v.calls).join(' · ')}</td></tr>`).join('') || '<tr><td colspan="7">No AI requests yet this month.</td></tr>'}
      </tbody></table></div>
      <div class="tw"><table><thead><tr><th>Model</th><th class="n">Requests</th><th class="n">Input</th><th class="n">Output</th><th class="n">Cost</th></tr></thead><tbody>
        ${Object.entries(models).sort((a, b) => b[1].cost - a[1].cost).map(([m, v]) => `<tr><td>${esc(m)}</td><td class="n">${num(v.calls)}</td><td class="n">${num(v.in)}</td><td class="n">${num(v.out)}</td><td class="n">${usd(v.cost, 3)}</td></tr>`).join('') || '<tr><td colspan="5">—</td></tr>'}
      </tbody></table></div>
      <h3>Recent routing decisions</h3>
      <div class="tw"><table><thead><tr><th>Time</th><th>Dashboard</th><th>Task</th><th>Tier → model</th><th>Why</th><th class="n">Tokens in / out</th><th class="n">Cost</th><th>Flags</th></tr></thead><tbody>
        ${(u.recent || []).slice(0, 60).map((r) => `<tr><td>${esc(String(r.at || '').slice(5, 16).replace('T', ' '))}</td><td>${esc(dashName(r.t))}</td><td>${esc(MODE[r.mode] || r.mode)}</td><td>${esc(TL[r.tier] || r.tier)} → ${esc(r.model)}${r.via === 'anthropic-direct' ? ' <span class="pill warn">direct</span>' : ''}</td><td>${esc(r.reason)}${r.error ? ' <span class="bad">' + esc(r.error) + '</span>' : ''}</td><td class="n">${num(r.in)} / ${num(r.out)}</td><td class="n">${usd(r.cost, 4)}${r.estimated ? '*' : ''}</td><td>${[r.approved ? '<span class="pill on">approved</span>' : '', r.escalated ? '<span class="pill warn">escalated</span>' : '', r.fallback ? '<span class="pill warn">fallback</span>' : '', r.injection ? '<span class="pill bad">injection text removed</span>' : '', r.status && r.status !== 200 ? '<span class="pill bad">' + esc(r.status) + '</span>' : ''].join('')}</td></tr>`).join('') || '<tr><td colspan="8">No decisions yet.</td></tr>'}
      </tbody></table></div><p>* estimated from list prices (direct Claude fallback). Usage is saved about once a minute per server instance.</p>
      <div class="row"><button data-ai="csv">Export usage (CSV)</button><button data-ai="reload">Refresh</button></div>`;
    }
    el.innerHTML = `<div class="tp"><h2 id="ai-h">AI models &amp; usage</h2><p>One AI gateway for every dashboard: model routing through OpenRouter with Claude as orchestrator, budgets, approvals and usage tracking. Changes apply to all dashboards within a minute.</p>
      ${P.ok ? `<p class="ok">${esc(P.ok)}</p>` : ''}${P.msg ? `<p class="bad">${esc(P.msg)}</p>` : ''}${body}
      ${P.inline ? '' : '<div class="row" style="justify-content:flex-end"><button data-ai="close">Close</button></div>'}</div>`;
    el.querySelectorAll('[data-ai]').forEach((b) => b.addEventListener('click', () => act(b.dataset.ai, b)));
    el.querySelectorAll('select[data-tier]').forEach((sl) => sl.addEventListener('change', () => { const t = P.edit.tiers[sl.dataset.tier] = (P.edit.tiers[sl.dataset.tier] || []).slice(); t[+sl.dataset.i] = sl.value; P.edit.tiers[sl.dataset.tier] = t; }));
    el.querySelectorAll('input[data-budget]').forEach((i) => i.addEventListener('input', () => { const v = i.value.trim(); if (v === '') delete P.edit.budgets[i.dataset.budget]; else P.edit.budgets[i.dataset.budget] = Number(v); }));
    const ap = el.querySelector('#ai-appr'); if (ap) ap.addEventListener('input', () => { P.edit.approvalUsd = Number(ap.value); });
    const db = el.querySelector('#ai-defb'); if (db) db.addEventListener('input', () => { P.edit.defaultBudgetUsd = Number(db.value); });
    const z = el.querySelector('#ai-zdr'); if (z) z.addEventListener('change', () => { P.edit.zdr = z.checked; save({ zdr: z.checked }, z.checked ? 'Zero data retention only: on.' : 'Zero data retention only: off.'); });
    const rt = el.querySelector('#ai-router'); if (rt) rt.addEventListener('change', () => { P.edit.claudeRouter = rt.checked; save({ claudeRouter: rt.checked }, 'Claude router ' + (rt.checked ? 'on.' : 'off.')); });
  }
  async function save(patch, okMsg) {
    P.msg = null; P.ok = null; P.busy = true; render();
    try { await post('config', patch); P.ok = okMsg; await load(); } catch (e) { P.msg = e.message; }
    P.busy = false; render();
  }
  function csv() {
    const u = P.use || {}; const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const rows = [['time', 'dashboard', 'task', 'tier', 'model', 'via', 'reason', 'input_tokens', 'cached_tokens', 'output_tokens', 'cost_usd', 'estimated', 'approved', 'escalated', 'fallback', 'injection_removed', 'status']]
      .concat((u.recent || []).map((r) => [r.at, dashName(r.t), r.mode, r.tier, r.model, r.via, r.reason, r.in, r.cached, r.out, r.cost, !!r.estimated, !!r.approved, !!r.escalated, !!r.fallback, r.injection || 0, r.status]));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map(q).join(',')).join('\n')], { type: 'text/csv' })); a.download = 'ai-usage-' + (u.month || 'month') + '.csv';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  async function act(a, btn) {
    if (a === 'close') return closePanel();
    if (a === 'reload') { P.ok = null; P.msg = null; return load(); }
    if (a === 'csv') return csv();
    P.msg = null; P.ok = null;
    if (a === 'savekey') {
      const k = (document.getElementById('ai-key') || {}).value || '';
      if (!k.trim()) { P.msg = 'Paste the OpenRouter key first.'; return render(); }
      if (P.st.key.set && !confirm('Replace the OpenRouter key for every dashboard?')) return;
      btn.disabled = true; try { const j = await post('key', { key: k.trim() }); P.ok = j.message; await load(); } catch (e) { P.msg = e.message; render(); } return;
    }
    if (a === 'delkey') { if (!confirm('Remove the OpenRouter key? Dashboards will use the direct Claude API (or stop if it is not set).')) return; try { const j = await post('delkey'); P.ok = j.message; await load(); } catch (e) { P.msg = e.message; render(); } return; }
    if (a === 'savetiers') {
      const t = {}; ['economy', 'standard', 'premium'].forEach((k) => { t[k] = (P.edit.tiers[k] || []).filter(Boolean).filter((v, i, s) => s.indexOf(v) === i); });
      if (!confirm('Save these routing tiers for every dashboard?')) return;
      return save({ tiers: t }, 'Routing saved.');
    }
    if (a === 'autotiers') { if (!confirm('Go back to automatic tiers from OpenRouter\'s model list?')) return; return save({ tiers: null }, 'Automatic routing restored.'); }
    if (a === 'savebudgets') { if (!confirm('Save budgets and the approval limit for every dashboard?')) return; return save({ approvalUsd: P.edit.approvalUsd, defaultBudgetUsd: P.edit.defaultBudgetUsd, budgets: P.edit.budgets }, 'Budgets saved.'); }
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && P.open && !document.getElementById('ai-ap')) closePanel(); });
  new MutationObserver(() => { clearTimeout(adminButton._t); adminButton._t = setTimeout(adminButton, 80); }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(adminButton, 1500);
  window.SEOAI = {
    open: () => { if (!isMaster()) return; try { window.SEO.act.show_section('aimodels', { noUndo: true }); window.SEO.render(); } catch (e) { openPanel(); } },
    mount: () => { const host = document.getElementById('ai-panel'); if (!host || !isMaster()) return; P.inline = true; P.open = true; host.dataset.m = '1'; if (P.st) { render(); load(); } else openPanel(); },
  };
})();
