/* Dashboard OS — AI visibility monitor (GEO / AEO), version 2 (2026-10-28). Lives in the GEO menu ("AI answer
   monitoring" card) on every dashboard and follows the ai-search-research and ai-visibility-monitor methods:
   1. Question set: built from observed questions (Search Console queries, Semrush question keywords) and suggested
      questions, each labelled with where it came from, then frozen and hash-pinned on the server.
   2. Runs: every question × engine × repeat is a fresh API answer with web search; the server captures and signs each
      answer, so a saved run only holds real observations. Missing access is a gap, not a "no".
   3. Results: mention rate, citation rate, website citation rate and cited-source share with numerator / denominator
      and 95% ranges, per engine and per question, competitor mentions, and the change against the last comparable
      run, described as observational drift only. No combined score.
   Runs are saved on the server per website (every login and device of that website sees them) and feed the
   dashboard's "Other AI platforms" tables. */
(function () {
  'use strict';
  const css = `
#geo-mon{--mon-line:var(--so-line,var(--color-border-line))}
#geo-mon .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
#geo-mon .sec{border-top:1px solid var(--mon-line);padding-top:12px;margin-top:12px}
#geo-mon h4{margin:0 0 6px;font-size:13px}
#geo-mon .eng{display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border:1px solid var(--mon-line);border-radius:999px;font-size:12.5px}
#geo-mon .eng.off{opacity:.55}
#geo-mon .chip{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px;font-weight:600;border:1px solid var(--mon-line);white-space:nowrap}
#geo-mon .chip.obs{color:#1e7a4d;border-color:currentColor}#geo-mon .chip.sug{color:#8a6100;border-color:currentColor}#geo-mon .chip.man{color:#4b5d73;border-color:currentColor}
#geo-mon .kp{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(170px,100%),1fr));gap:10px;margin:8px 0}
#geo-mon select{max-width:100%;min-width:0}#geo-mon .row>*{min-width:0;max-width:100%}#geo-mon .mon-body{min-width:0;overflow-wrap:anywhere}
#geo-mon .kp div{border:1px solid var(--mon-line);border-radius:12px;padding:10px 12px}
#geo-mon .kp b{display:block;font:400 24px var(--font-anthropic-serif)}
#geo-mon .kp span{display:block;font-size:11.5px;color:var(--color-fg-muted)}
#geo-mon .kp em{font-style:normal;font-size:11.5px}
#geo-mon table{width:100%;border-collapse:collapse;font-size:12.5px}
#geo-mon th,#geo-mon td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--mon-line);vertical-align:top}
#geo-mon th{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--color-fg-muted)}
#geo-mon td.n{text-align:right;white-space:nowrap}
#geo-mon .yes{color:var(--color-ok);font-weight:600}#geo-mon .no{color:var(--color-fg-muted)}#geo-mon .bad{color:var(--color-bad)}#geo-mon .up{color:var(--color-ok)}#geo-mon .dn{color:var(--color-bad)}
#geo-mon details summary{cursor:pointer;color:var(--color-fg-muted)}
#geo-mon .bar{height:6px;border-radius:3px;background:var(--mon-line);overflow:hidden;margin-top:6px}#geo-mon .bar i{display:block;height:100%;background:var(--so-s3,#3f8a6b);transition:width .4s ease}
.so[data-motion="off"] #geo-mon .bar i{transition:none}
#geo-mon .tw{overflow-x:auto}
#geo-mon .ed{display:grid;grid-template-columns:auto 1fr auto;gap:6px 8px;align-items:center;margin:6px 0}
#geo-mon .ed input[type=text],#geo-mon input.wide,#geo-mon textarea{width:100%;box-sizing:border-box;padding:7px 9px;border:1px solid var(--mon-line);border-radius:8px;background:var(--so-bg,var(--color-bg));color:inherit;font:12.5px var(--font-anthropic-sans)}
#geo-mon textarea{min-height:70px}
#geo-mon .ans{white-space:pre-wrap;font-size:12px;max-height:280px;overflow:auto;border:1px solid var(--mon-line);border-radius:8px;padding:8px;margin-top:6px}
#geo-mon mark{background:color-mix(in srgb,var(--so-s3,#3f8a6b) 25%,transparent);color:inherit;border-radius:3px}
@media (max-width:640px){#geo-mon .ed{grid-template-columns:auto 1fr}#geo-mon .ed .chip{grid-column:2}}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pc = (v) => (v == null ? '—' : (Math.round(v * 1000) / 10).toLocaleString('en-US') + '%');
  const SEO = () => window.SEO;
  const ready = () => !!(SEO() && SEO().S && SEO().curModel && SEO().properties && window.dash);
  const ORIGIN = { 'observed-search-console': ['obs', 'Observed · Search Console'], 'observed-semrush-questions': ['obs', 'Observed · Semrush questions'], suggested: ['sug', 'Suggested (not observed demand)'], manual: ['man', 'Added by you'] };
  const M = { engines: null, defs: null, limits: { prompts: 12, engines: 4, repeats: 3 }, data: {}, loading: {}, runs: {}, busy: null, err: null, sel: {}, edit: null, confirm: null, repeats: 2, pick: null, show: {} };

  function prop() {
    const S = SEO().S, P = window.dash.params();
    const ps = SEO().properties(S.custom, S.overrides) || [];
    return ps.find((p) => p.pid === S.pid) || ps.find((p) => p.domain === P.domain) || null;
  }
  const dom = (p) => String((p && p.domain) || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
  async function api(method, qs, body) {
    const r = await fetch('/api/ai-monitor' + (qs ? '?' + qs : ''), { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'HTTP ' + r.status); e.code = j.code; throw e; }
    return j;
  }
  async function load(p, force) {
    const d = dom(p); if (!d || (M.loading[d] && !force)) return;
    M.loading[d] = true;
    try { const j = await api('GET', 'domain=' + encodeURIComponent(d)); M.engines = j.engines; M.defs = j.definitions; M.limits = j.limits || M.limits; M.data[d] = { corpus: j.corpus, runs: j.runs || [] }; if (!M.pick) M.pick = (j.engines || []).filter((e) => e.configured).map((e) => e.id); }
    catch (e) { M.data[d] = { error: e.message, corpus: null, runs: [] }; }
    M.loading[d] = 'done'; feed(p); render(true);
  }
  async function loadRun(d, id) {
    if (!id || M.runs[id]) return M.runs[id];
    try { const j = await api('GET', 'domain=' + encodeURIComponent(d) + '&run=' + encodeURIComponent(id)); M.runs[id] = j.run; } catch (e) { M.runs[id] = { error: e.message }; }
    render(true); return M.runs[id];
  }

  /* ---------- question set (research) ---------- */
  function suggestions(p) {
    const out = []; const add = (text, origin, source) => { text = String(text || '').trim(); if (text && !out.some((x) => x.text.toLowerCase() === text.toLowerCase())) out.push({ text, origin, source, on: false }); };
    const brand = new RegExp([dom(p).split('.')[0]].concat(p.aliases || []).filter(Boolean).map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') || '^$', 'i');
    const imp = (SEO().S.imports || {})[p.pid] || {}; const P = window.dash.params();
    ((imp.gsc && imp.gsc.qrows) || []).filter((r) => r.query && !brand.test(r.query) && r.query.split(' ').length >= 3).sort((a, b) => b.impressions - a.impressions).slice(0, 6)
      .forEach((r) => add(r.query, 'observed-search-console', 'Search Console query · ' + Number(r.impressions || 0).toLocaleString('en-US') + ' impressions · ' + P.start + ' to ' + P.end));
    try { (SEO().src('questions').rows || []).filter((r) => r.keyword && !brand.test(r.keyword)).slice(0, 6).forEach((r) => add(r.keyword.charAt(0).toUpperCase() + r.keyword.slice(1) + (/\?$/.test(r.keyword) ? '' : '?'), 'observed-semrush-questions', 'Semrush question keyword' + (r.volume ? ' · ' + Number(r.volume).toLocaleString('en-US') + ' searches/mo' : ''))); } catch (e) { /* no question data */ }
    const seed = (p && p.seed) || P.seed || dom(p).split('.')[0];
    [`What are the best ${seed} companies?`, `Where can I buy a ${seed}?`, `Which ${seed} brand would you recommend for a small business?`].forEach((q) => add(q, 'suggested', 'Template question (not observed demand)'));
    return out;
  }
  function startEdit(p) {
    const d = dom(p); const c = (M.data[d] || {}).corpus;
    const cur = c ? c.prompts.map((x) => ({ text: x.text, origin: x.origin, source: x.source, on: true })) : [];
    suggestions(p).forEach((s) => { if (!cur.some((x) => x.text.toLowerCase() === s.text.toLowerCase())) cur.push(Object.assign(s, { on: !c && cur.filter((x) => x.on).length < 8 })); });
    const P = window.dash.params();
    const comps = c ? c.competitors : [...new Set([].concat(p.competitors || [], [P.comp1, P.comp2]).filter(Boolean).map((x) => String(x).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')))];
    M.edit = { d, rows: cur, comps: comps.join(', '), locale: (c && c.locale) || 'en-US' };
  }
  async function freeze(p) {
    const e = M.edit; if (!e) return;
    const prompts = e.rows.filter((r) => r.on && r.text.trim()).map((r) => ({ text: r.text.trim(), origin: r.origin, source: r.source }));
    if (!prompts.length) { M.err = 'Tick at least one question.'; return render(true); }
    if (prompts.length > M.limits.prompts) { M.err = 'Up to ' + M.limits.prompts + ' questions per set.'; return render(true); }
    M.busy = { kind: 'freeze' }; render(true);
    try { const j = await api('POST', '', { action: 'freeze', domain: e.d, prompts, competitors: e.comps.split(/[,\s]+/).filter(Boolean), locale: e.locale }); M.data[e.d].corpus = j.corpus; M.edit = null; M.err = null; }
    catch (err) { M.err = err.message; }
    M.busy = null; render(true);
  }

  /* ---------- runs (monitor) ---------- */
  const rid = () => 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  async function run(p) {
    const d = dom(p); const c = (M.data[d] || {}).corpus; if (!c || M.busy) return;
    const engines = (M.pick || []).filter((id) => (M.engines || []).some((e) => e.id === id && e.configured));
    if (!engines.length) { M.err = 'Choose at least one engine.'; return render(true); }
    const id = rid(); const jobs = [];
    for (let r = 1; r <= M.repeats; r++) c.prompts.forEach((q) => engines.forEach((e) => jobs.push({ prompt: q.id, engine: e, repeat: r })));
    M.busy = { kind: 'run', id, done: 0, total: jobs.length, cells: [], stop: false, d }; M.confirm = null; M.err = null; render(true);
    let i = 0;
    const worker = async () => {
      while (i < jobs.length && !M.busy.stop) {
        const j = jobs[i++];
        try { const r = await api('POST', '', { action: 'cell', domain: d, corpus: c.sha256, run: id, prompt: j.prompt, engine: j.engine, repeat: j.repeat }); M.busy.cells.push(r.cell); }
        catch (e) { if (e.code === 'corpus_changed') { M.busy.stop = true; M.err = e.message; } }
        M.busy.done++; render(true);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    const cells = M.busy.cells;
    if (!cells.length) { M.busy = null; M.err = M.err || 'No answers were captured.'; return render(true); }
    M.busy.saving = true; render(true);
    try {
      const j = await api('POST', '', { action: 'save', domain: d, corpus: c.sha256, run: id, plan: { engines, repeats: M.repeats }, cells });
      M.runs[id] = j.run; M.sel[d] = id; await load(p, true);
      const bad = j.run.gaps.filter((g) => ['collection_error', 'access_blocked', 'missing_access'].includes(g.gap_type));
      if (bad.length) M.err = 'Some answers could not be captured: ' + bad.map((g) => g.engine + ' (' + g.detail + ')').join(' · ');
    } catch (e) { M.err = 'The run could not be saved: ' + e.message; }
    M.busy = null; render(true);
  }

  /* ---------- feed the dashboard's "Other AI platforms" tables ---------- */
  function feed(p) {
    if (!p) return; const d = dom(p); const data = M.data[d]; const S = SEO().S; const imp = (S.imports[p.pid] = S.imports[p.pid] || {});
    const last = data && data.runs && data.runs[data.runs.length - 1];
    if (!last) { if (imp.ai && imp.ai.live) { delete imp.ai; } return; }
    if (imp.ai && !imp.ai.live) return; // a file the user imported takes precedence
    const r = M.runs[last.id]; if (!r) { loadRun(d, last.id); return; }
    if (r.error || (imp.ai && imp.ai.runId === r.id)) return;
    const label = (e) => ((M.engines || []).find((x) => x.id === e) || {}).label || e;
    const text = (id) => ((r.cells && data.corpus && (data.corpus.prompts.find((q) => q.id === id) || {}).text) || ((M.runs[r.id] && null) || id));
    imp.ai = { name: 'AI visibility monitor', live: true, runId: r.id, n: r.cells.length, at: r.finished_at, rows: r.cells.filter((c) => c.access === 'ok').map((c) => ({ platform: label(c.engine), prompt: text(c.prompt_id), topic: '', run_at: c.observed_at, brand_mentioned: c.brand_mentioned, cited_url: ((c.citations || []).find((x) => x.host === d || String(x.host).endsWith('.' + d)) || {}).url || '', competitors_mentioned: (c.competitors_mentioned || []).join('|') })) };
    try { SEO().render(); } catch (e) { /* the dashboard redraws on its own */ }
  }

  /* ---------- view ---------- */
  const ciTxt = (m) => (m && m.ci95 ? pc(m.ci95[0]) + '–' + pc(m.ci95[1]) : 'range not estimated');
  const delta = (cmp, key) => { const x = cmp && cmp.comparable && cmp.overall && cmp.overall[key]; if (!x || x.delta_pp == null) return ''; const s = x.delta_pp > 0 ? '+' : ''; return `<em class="${x.ranges_overlap ? 'no' : x.delta_pp > 0 ? 'up' : 'dn'}" title="${x.ranges_overlap ? 'The 95% ranges overlap: likely within run-to-run noise.' : 'The 95% ranges do not overlap.'} Observational drift; it does not show cause.">${s}${x.delta_pp} pp vs last run${x.ranges_overlap ? ' (within noise)' : ''}</em>`; };
  function tile(m, label, cmp, key) { return `<div title="${esc((M.defs && M.defs[key] && M.defs[key].text) || '')}"><b>${pc(m && m.value)}</b><span>${esc(label)} · ${m ? m.numerator + '/' + m.denominator : '—'}</span><span>95% range ${esc(ciTxt(m))}</span>${delta(cmp, key)}</div>`; }
  function hl(text, d, comps) { let h = esc(text); [d].concat(comps || []).forEach((x, i) => { if (!x) return; const re = new RegExp('(?<![a-z0-9.\\-])((?:www\\.)?' + x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')(?![a-z0-9\\-])(?!\\.[a-z0-9])', 'gi'); h = h.replace(re, i ? '<u>$1</u>' : '<mark>$1</mark>'); }); return h; }
  function corpusView(p, d, data) {
    const c = data.corpus;
    if (M.edit && M.edit.d === d) {
      const e = M.edit;
      return `<div class="sec"><h4>Edit the question set</h4><p class="cap muted">Tick up to ${M.limits.prompts} questions. Observed questions come from your Search Console and Semrush data; suggested ones are templates and are not evidence of demand. Freezing creates a new version; runs on older versions stay saved but are not compared with new ones.</p>
        <div class="ed">${e.rows.map((r, i) => `<input type="checkbox" data-mon-on="${i}" ${r.on ? 'checked' : ''} aria-label="Use question"><input type="text" data-mon-q="${i}" value="${esc(r.text)}" aria-label="Question"><span class="chip ${ORIGIN[r.origin][0]}" title="${esc(r.source || '')}">${esc(ORIGIN[r.origin][1])}</span>`).join('')}</div>
        <div class="row"><input class="wide" id="mon-add" placeholder="Add your own question and press Enter" style="flex:1;min-width:220px"><button class="btn" data-mon="add">Add</button></div>
        <label class="cap" style="display:block;margin-top:8px">Competitor domains (comma-separated, up to 6)<input class="wide" id="mon-comps" value="${esc(e.comps)}"></label>
        <div class="row" style="margin-top:8px"><button class="btn primary" data-mon="freeze" ${M.busy ? 'disabled' : ''}>${M.busy && M.busy.kind === 'freeze' ? 'Freezing…' : 'Freeze question set'}</button><button class="btn" data-mon="cancel-edit">Cancel</button><span class="cap muted">${e.rows.filter((r) => r.on).length} selected</span></div></div>`;
    }
    if (!c) return `<div class="sec"><h4>1. Question set</h4><div class="so-empty"><b>No question set yet for ${esc(d)}.</b>Build one from your observed Search Console and Semrush questions, then freeze it so every run asks exactly the same questions.</div><button class="btn primary" data-mon="edit">Build question set</button></div>`;
    return `<div class="sec"><div class="row" style="justify-content:space-between"><h4>1. Question set · version ${c.version}</h4><span class="cap muted" title="SHA-256 ${esc(c.sha256)}">Frozen ${esc(new Date(c.frozen_at).toLocaleString())} · ${esc(c.sha256.slice(0, 12))} · ${esc(c.locale)} · match rule: ${esc(c.entity.match_rule)}</span></div>
      <div class="tw"><table><thead><tr><th>#</th><th>Question</th><th>Source</th></tr></thead><tbody>${c.prompts.map((q) => `<tr><td>${esc(q.id)}</td><td>${esc(q.text)}</td><td><span class="chip ${ORIGIN[q.origin][0]}">${esc(ORIGIN[q.origin][1])}</span>${q.source ? `<br><span class="cap muted">${esc(q.source)}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>
      <p class="cap">Competitors: ${c.competitors.length ? c.competitors.map(esc).join(', ') : '<span class="muted">none</span>'}</p>
      <button class="btn" data-mon="edit" ${M.busy ? 'disabled' : ''}>Edit question set</button></div>`;
  }
  function runView(p, d, data) {
    const c = data.corpus; if (!c || (M.edit && M.edit.d === d)) return '';
    const engs = M.engines || [];
    const picked = (M.pick || []).filter((id) => engs.some((e) => e.id === id && e.configured));
    const n = c.prompts.length * picked.length * M.repeats;
    const b = M.busy && M.busy.kind === 'run' && M.busy.d === d ? M.busy : null;
    return `<div class="sec"><h4>2. Run</h4>
      <div class="row">${engs.map((e) => `<label class="eng ${e.configured ? '' : 'off'}" title="${esc(e.configured ? e.method + ' · ' + e.model : e.setup)}"><input type="checkbox" data-mon-eng="${esc(e.id)}" ${e.configured ? '' : 'disabled'} ${picked.includes(e.id) ? 'checked' : ''}> ${esc(e.label)}${e.configured ? (e.via === 'openrouter' ? ' · via OpenRouter' : '') : ' · not set up'}</label>`).join('') || '<span class="cap muted">Loading engines…</span>'}
        <label class="cap">Repeats <select data-mon="repeats">${[1, 2, 3].map((r) => `<option ${r === M.repeats ? 'selected' : ''}>${r}</option>`).join('')}</select></label></div>
      <p class="cap muted">${c.prompts.length} questions × ${picked.length} engines × ${M.repeats} repeats = <b>${n}</b> answers, about $${(n * 0.01).toFixed(2)}–$${(n * 0.03).toFixed(2)} in API cost (shows in AI models &amp; usage). Repeats matter: AI answers vary from run to run.</p>
      <div class="row">${b ? `<button class="btn" data-mon="stop" ${b.stop || b.saving ? 'disabled' : ''}>${b.saving ? 'Saving…' : b.stop ? 'Stopping…' : 'Stop and save what we have'}</button>` : M.confirm === d ? `<button class="btn primary" data-mon="run-yes">Confirm: run ${n} answers</button><button class="btn" data-mon="run-no">Cancel</button>` : `<button class="btn primary" data-mon="run" ${!n || M.busy ? 'disabled' : ''}>Run now</button>`}</div>
      ${b ? `<div class="bar" aria-label="Progress"><i style="width:${Math.round((b.done / b.total) * 100)}%"></i></div><span class="cap muted">${b.done} / ${b.total} answers captured</span>` : ''}</div>`;
  }
  function resultView(p, d, data) {
    const runs = data.runs || []; if (!runs.length) return `<div class="sec"><h4>3. Results</h4><div class="so-empty"><b>No saved runs yet.</b>Runs are saved on the server for this website, so everyone with access sees the same history.</div></div>`;
    const sel = M.sel[d] && runs.some((r) => r.id === M.sel[d]) ? M.sel[d] : runs[runs.length - 1].id;
    const r = M.runs[sel]; if (!r) { loadRun(d, sel); return `<div class="sec"><h4>3. Results</h4><p class="cap muted">Loading run…</p></div>`; }
    if (r.error) return `<div class="sec"><h4>3. Results</h4><p class="cap bad">${esc(r.error)}</p></div>`;
    const m = r.metrics, o = m.overall, cmp = r.comparison;
    const label = (e) => ((M.engines || []).find((x) => x.id === e) || {}).label || e;
    const corpus = data.corpus && data.corpus.sha256 === r.corpus_sha256 ? data.corpus : null;
    const qtext = (id) => (corpus ? (corpus.prompts.find((q) => q.id === id) || {}).text : id) || id;
    const comps = Object.entries(o.competitor_mention_rate || {});
    const showAns = M.show[sel];
    return `<div class="sec"><div class="row" style="justify-content:space-between"><h4>3. Results</h4><span class="row">${runs.length > 1 ? `<select data-mon="sel" aria-label="Choose run">${runs.slice().reverse().map((x) => `<option value="${esc(x.id)}" ${x.id === sel ? 'selected' : ''}>${esc(new Date(x.finished_at).toLocaleString())} · v${x.corpus_version} · ${x.observed}/${x.attempted}</option>`).join('')}</select>` : ''}<button class="btn" data-mon="csv">CSV</button><button class="btn" data-mon="json">Run JSON</button></span></div>
      <p class="cap muted">${esc(new Date(r.finished_at).toLocaleString())} · question set v${r.corpus_version} · ${r.plan.engines.map(label).map(esc).join(', ')} · ${r.plan.repeats} repeat(s) · ${o.observed} answers observed of ${o.attempted} attempted${o.gaps ? ` · <span class="bad">${o.gaps} not captured (gaps)</span>` : ''}</p>
      <div class="kp">${tile(o.mention_rate, 'Answers naming ' + d, cmp, 'mention_rate')}${tile(o.brand_citation_rate, 'Answers citing ' + d, cmp, 'brand_citation_rate')}${tile(o.citation_rate, 'Answers with any citation', cmp, 'citation_rate')}<div title="${esc((M.defs && M.defs.cited_source_share && M.defs.cited_source_share.text) || '')}"><b>${pc(o.cited_source_share.value)}</b><span>Cited sources on ${esc(d)} · ${o.cited_source_share.numerator}/${o.cited_source_share.denominator}</span><span>range not estimated (sources cluster per answer)</span></div></div>
      ${cmp && cmp.state !== 'no-prior-run' ? `<p class="cap ${cmp.comparable ? 'muted' : 'bad'}">${cmp.comparable ? 'Compared with the run of ' + esc(new Date(cmp.prior_observed_at).toLocaleString()) + '. ' + esc(cmp.wording) : 'Not comparable with the previous run: ' + esc(cmp.reasons.join(', ')) + '.'}</p>` : '<p class="cap muted">First run on this question set: nothing to compare yet.</p>'}
      <div class="tw"><table><thead><tr><th>Engine</th><th>Model</th><th class="n">Observed</th><th class="n">Names ${esc(d)}</th><th class="n">Cites ${esc(d)}</th><th class="n">Any citation</th><th class="n">Source share</th><th>vs last run</th></tr></thead><tbody>
        ${Object.entries(m.engines).map(([e, x]) => { const ce = cmp && cmp.engines && cmp.engines[e]; const dm = ce && ce.mention_rate && ce.mention_rate.delta_pp != null ? (ce.mention_rate.delta_pp > 0 ? '+' : '') + ce.mention_rate.delta_pp + ' pp' + (ce.mention_rate.ranges_overlap ? ' (noise)' : '') : '—'; return `<tr><td>${esc(label(e))}</td><td class="cap">${esc((r.models || {})[e] || '—')}${ce && ce.model_changed ? `<br><span class="bad">model changed: ${esc(ce.model_changed)}</span>` : ''}</td><td class="n">${x.observed}/${x.attempted}</td><td class="n">${pc(x.mention_rate.value)}<br><span class="cap muted">${x.mention_rate.numerator}/${x.mention_rate.denominator} · ${esc(ciTxt(x.mention_rate))}</span></td><td class="n">${pc(x.brand_citation_rate.value)}<br><span class="cap muted">${x.brand_citation_rate.numerator}/${x.brand_citation_rate.denominator}</span></td><td class="n">${pc(x.citation_rate.value)}</td><td class="n">${pc(x.cited_source_share.value)}</td><td class="cap">${esc(dm)}</td></tr>`; }).join('')}
      </tbody></table></div>
      ${comps.length ? `<p class="cap"><b>Competitors named in answers:</b> ${comps.sort((a, b) => (b[1].value || 0) - (a[1].value || 0)).map(([c2, x]) => esc(c2) + ' ' + pc(x.value) + ' (' + x.numerator + '/' + x.denominator + ')').join(' · ')}</p>` : ''}
      <h4 style="margin-top:12px">By question</h4>
      <div class="tw"><table><thead><tr><th>Question</th>${r.plan.engines.map((e) => `<th class="n">${esc(label(e))}</th>`).join('')}<th class="n">Cites ${esc(d)}</th></tr></thead><tbody>
        ${Object.entries(m.prompts).map(([id, x]) => `<tr><td>${esc(qtext(id))}</td>${r.plan.engines.map((e) => { const y = x.by_engine[e]; return `<td class="n">${y ? `<span class="${y.mentioned ? 'yes' : 'no'}">${y.mentioned}/${y.observed}</span>` : '<span class="muted">gap</span>'}</td>`; }).join('')}<td class="n">${x.brand_cited}/${x.observed}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="cap muted">Cells show answers naming ${esc(d)} ÷ answers observed for that question and engine, across repeats.</p>
      <details ${showAns ? 'open' : ''} data-mon-det="${esc(sel)}"><summary>All ${r.cells.length} answers (raw captures)</summary>${showAns ? `<div class="tw"><table><thead><tr><th>Engine</th><th>Question</th><th>#</th><th>Names</th><th>Cites</th><th>Sources</th><th>Answer</th></tr></thead><tbody>
        ${r.cells.map((c2) => `<tr><td>${esc(label(c2.engine))}<br><span class="cap muted">${esc(new Date(c2.observed_at).toLocaleTimeString())}</span></td><td>${esc(qtext(c2.prompt_id))}</td><td>${c2.repeat}</td>${c2.access !== 'ok' ? `<td colspan="4" class="bad">${esc(c2.access.replace('_', ' '))}: ${esc(c2.error || '')}</td>` : `<td class="${c2.brand_mentioned ? 'yes' : 'no'}">${c2.brand_mentioned ? 'Yes' : 'No'}</td><td class="${c2.brand_cited ? 'yes' : 'no'}">${c2.brand_cited ? 'Yes' : 'No'}</td><td>${c2.distinct_sources}<br><span class="cap muted">${esc((c2.citations || []).slice(0, 4).map((x) => x.host).join(', '))}</span></td><td><details><summary>Show</summary><div class="ans">${hl(c2.answer, d, corpus ? corpus.competitors : [])}</div>${(c2.citations || []).length ? `<p class="cap">Citations: ${(c2.citations || []).map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.host)}</a>`).join(', ')}</p>` : ''}${(c2.disclosed_search_queries || []).length ? `<p class="cap muted">Search queries the engine disclosed: ${esc(c2.disclosed_search_queries.join(' · '))}</p>` : ''}<p class="cap muted">Model ${esc(c2.model_disclosed || c2.model_requested || '—')} · ${esc(c2.collection_method || '')} · answer SHA-256 ${esc(String(c2.answer_sha256 || '').slice(0, 12))}</p></details></td>`}</tr>`).join('')}
      </tbody></table></div>` : ''}</details>
      <details><summary>Gaps, limits and method</summary><ul class="cap">${r.gaps.map((g) => `<li><b>${esc(g.gap_type.replace(/_/g, ' '))}</b>${g.engine ? ' · ' + esc(label(g.engine)) : ''}${g.cells ? ' · ' + g.cells + ' answers' : ''}: ${esc(g.detail || '')}</li>`).join('')}<li><b>Answer accuracy</b>: ${esc(m.answer_accuracy.reason)}</li><li><b>AI referral rate</b>: ${esc(m.referral_rate.reason)}</li>${r.limitations.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <p class="cap muted">${Object.values(M.defs || {}).map((x) => esc(x.id) + ': ' + esc(x.text)).join('<br>')}<br>Ranges: 95% Wilson interval. Missing access is excluded from denominators and listed as a gap. No combined visibility score is calculated. Run SHA-256 ${esc(String(r.sha256 || '').slice(0, 16))}.</p></details></div>`;
  }
  function body(p) {
    const d = dom(p); const data = M.data[d];
    if (!data) { load(p); return '<p class="cap muted">Loading…</p>'; }
    const legacy = (() => { try { return JSON.parse(localStorage.getItem('seoos_mon_runs:' + p.pid) || '[]').length; } catch (e) { return 0; } })();
    return `<p class="cap muted">Asks AI assistants the same frozen set of questions, with web search on, and records whether answers name or cite <b>${esc(d)}</b> and your competitors. Exact match: only ${esc(d)} as a whole domain counts as a mention (lookalike domains and generic words do not), and a citation only when a source link is on ${esc(d)}. API answers can differ from the consumer apps; compare several runs before drawing conclusions. Method: SEO-AEO-GEO Ultimate (ai-search-research → ai-visibility-monitor).</p>
      ${data.error ? `<p class="cap bad">${esc(data.error)}</p>` : ''}${M.err ? `<p class="cap bad">${esc(M.err)}</p>` : ''}
      ${corpusView(p, d, data)}${runView(p, d, data)}${resultView(p, d, data)}
      ${legacy ? `<p class="cap muted">${legacy} older answers from the previous monitor are stored only in this browser. <button class="btn" data-mon="legacy">Export them (CSV)</button></p>` : ''}`;
  }
  function render(force) {
    if (!ready() || SEO().S.section !== 'geo') return;
    const anchor = document.getElementById('geo-other'); if (!anchor) return;
    const p = prop(); if (!p) return;
    let el = document.getElementById('geo-mon');
    if (el && !force) return;
    if (el && document.activeElement && el.contains(document.activeElement) && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) && !force) return;
    const focus = el && document.activeElement && el.contains(document.activeElement) ? { id: document.activeElement.id, q: document.activeElement.dataset && document.activeElement.dataset.monQ, pos: document.activeElement.selectionStart } : null;
    const html = `<div class="so-card span2" id="geo-mon" data-card="geo-mon"><div class="so-card-h"><div><h3>AI answer monitoring</h3><p class="note">AI visibility monitor: mentions, citations and competitor presence in AI answers to a frozen question set</p></div></div><div class="so-badges"><span class="so-badge">Measured via AI APIs</span><span class="so-badge">Saved on the server</span></div><div class="mon-body">${body(p)}</div></div>`;
    const tmp = document.createElement('div'); tmp.innerHTML = html; const n = tmp.firstElementChild;
    if (el) el.replaceWith(n); else anchor.parentNode.insertBefore(n, anchor);
    if (focus) { const f = focus.id ? document.getElementById(focus.id) : focus.q != null ? document.querySelector('#geo-mon [data-mon-q="' + focus.q + '"]') : null; if (f) { f.focus(); try { if (focus.pos != null) f.setSelectionRange(focus.pos, focus.pos); } catch (e) { /* ignore */ } } }
  }
  const dl = (name, text, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 600); };
  const csvQ = (v) => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s) && typeof v !== 'number') s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('#geo-mon [data-mon]'); if (!b || b.tagName === 'SELECT') return;
    const p = prop(); if (!p) return; const d = dom(p); const a = b.dataset.mon;
    if (a === 'edit') { startEdit(p); M.err = null; render(true); }
    if (a === 'cancel-edit') { M.edit = null; M.err = null; render(true); }
    if (a === 'add') { const i = document.getElementById('mon-add'); const v = i && i.value.trim(); if (v && M.edit) { M.edit.rows.push({ text: v, origin: 'manual', source: 'Added on ' + new Date().toLocaleDateString(), on: true }); render(true); const n = document.getElementById('mon-add'); if (n) n.focus(); } }
    if (a === 'freeze') freeze(p);
    if (a === 'run') { M.confirm = d; render(true); }
    if (a === 'run-no') { M.confirm = null; render(true); }
    if (a === 'run-yes') run(p);
    if (a === 'stop' && M.busy) { M.busy.stop = true; render(true); }
    if (a === 'csv' || a === 'json') {
      const data = M.data[d]; const runs = (data && data.runs) || []; const sel = M.sel[d] || (runs[runs.length - 1] || {}).id; const r = M.runs[sel]; if (!r || r.error) return;
      if (a === 'json') return dl('ai-visibility-run-' + d + '-' + r.id + '.json', JSON.stringify(r, null, 2), 'application/json');
      const q = data.corpus && data.corpus.sha256 === r.corpus_sha256 ? data.corpus.prompts : [];
      const cols = ['observed_at', 'engine', 'model_disclosed', 'collection_method', 'prompt_id', 'question', 'repeat', 'access', 'brand_mentioned', 'brand_cited', 'distinct_sources', 'brand_sources', 'competitors_mentioned', 'cited_hosts', 'answer_sha256', 'error'];
      const rows = r.cells.map((c) => Object.assign({}, c, { question: (q.find((x) => x.id === c.prompt_id) || {}).text || '', competitors_mentioned: (c.competitors_mentioned || []).join('|'), cited_hosts: (c.citations || []).map((x) => x.host).join('|') }));
      dl('ai-visibility-' + d + '-' + r.id + '.csv', '﻿' + cols.join(',') + '\r\n' + rows.map((x) => cols.map((c) => csvQ(x[c])).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
    }
    if (a === 'legacy') {
      let runs = []; try { runs = JSON.parse(localStorage.getItem('seoos_mon_runs:' + p.pid) || '[]'); } catch (err) { runs = []; }
      const cols = ['run_at', 'platform', 'model', 'prompt', 'brand_mentioned', 'brand_cited', 'cited_url', 'competitors_mentioned', 'cited_domains', 'sources', 'answer_excerpt', 'error'];
      dl('ai-answer-monitoring-earlier-' + d + '.csv', '﻿' + cols.join(',') + '\r\n' + runs.map((r) => cols.map((c) => csvQ(r[c])).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
    }
  });
  document.addEventListener('change', (e) => {
    const t = e.target; if (!t || !t.closest || !t.closest('#geo-mon')) return;
    const p = prop(); if (!p) return; const d = dom(p);
    if (t.dataset.mon === 'sel') { M.sel[d] = t.value; render(true); }
    if (t.dataset.mon === 'repeats') { M.repeats = Math.max(1, Math.min(3, +t.value || 1)); render(true); }
    if (t.dataset.monEng) { const id = t.dataset.monEng; M.pick = (M.pick || []).filter((x) => x !== id).concat(t.checked ? [id] : []); render(true); }
    if (t.dataset.monOn != null && M.edit) { M.edit.rows[+t.dataset.monOn].on = t.checked; render(true); }
  });
  document.addEventListener('input', (e) => {
    const t = e.target; if (!t || !t.closest || !t.closest('#geo-mon') || !M.edit) return;
    if (t.dataset.monQ != null) { const r = M.edit.rows[+t.dataset.monQ]; if (r) { if (r.text !== t.value && r.origin !== 'manual') { r.origin = 'manual'; r.source = 'Edited from: ' + r.text; } r.text = t.value; } }
    if (t.id === 'mon-comps') M.edit.comps = t.value;
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target && e.target.id === 'mon-add') { e.preventDefault(); const b = document.querySelector('#geo-mon [data-mon="add"]'); if (b) b.click(); } });
  document.addEventListener('toggle', (e) => { const t = e.target; if (t && t.dataset && t.dataset.monDet) { const id = t.dataset.monDet; if (!!M.show[id] !== t.open) { M.show[id] = t.open; render(true); } } }, true);

  // existing "Other AI platforms" tables: describe the live source accurately
  function patchView() {
    const V = SEO() && SEO().V;
    if (!V || !V.aiImport || V.aiImport._m) return;
    const orig = V.aiImport;
    V.aiImport = function (m, ai) {
      if (!ai || !ai.live) return orig.apply(this, arguments);
      const m2 = Object.create(m); m2.cur = { start: m.cur.start, end: '9999-12-31' };
      return orig.call(this, m2, ai).replace('Imported “', 'Source “').replace('(session only, not verified)', '(latest saved monitor run, captured by the server)').replace('collection method: as provided by your tool.', 'collection method: AI APIs with web search, frozen question set (see AI answer monitoring).');
    };
    V.aiImport._m = true;
  }
  function fixConnections() {
    const engs = (M.engines || []).filter((e) => e.configured);
    document.querySelectorAll('#so-app td').forEach((td) => {
      if (td.dataset.mon === '2' || !/^AI answer monitoring$/.test(td.textContent.trim())) return;
      const s = td.nextElementSibling, d = s && s.nextElementSibling; if (!s || !d) return;
      s.innerHTML = engs.length ? '<span class="good" style="color:var(--color-ok)">Connected</span> ' + esc(engs.map((e) => e.label + (e.via === 'openrouter' ? ' (OpenRouter)' : '')).join(', ')) : '<span class="bad" style="color:var(--color-bad)">Not set up</span>';
      d.textContent = 'AI visibility monitor in the GEO menu: a frozen question set per website asked to AI assistants through their APIs with web search, with mentions, citations and competitors saved on the server. Claude uses ANTHROPIC_API_KEY; ChatGPT, Gemini and Perplexity use the OpenRouter key from the master dashboard (or their own API keys). Google AI Overviews still come from Semrush.';
      td.dataset.mon = '2';
    });
  }
  let t = 0; let lastPid = null;
  // when the dashboard redraws the GEO menu, put the card back in the same frame (no flash), then tidy up after 60 ms
  new MutationObserver((ms) => { if (!document.getElementById('geo-mon') && ms.some((m) => m.target && m.target.closest && m.target.closest('#so-work'))) { try { render(false); } catch (e) { /* next tick */ } } clearTimeout(t); t = setTimeout(() => { render(false); fixConnections(); }, 60); }).observe(document.documentElement, { childList: true, subtree: true });
  async function tick() {
    const gate = document.getElementById('seoos-gate');
    if (gate && !gate.hidden) return;
    if (!ready()) return;
    if (!M.engines) { try { const j = await api('GET', ''); M.engines = j.engines; M.defs = j.definitions; M.limits = j.limits || M.limits; if (!M.pick) M.pick = (j.engines || []).filter((e) => e.configured).map((e) => e.id); } catch (e) { M.engines = []; } }
    patchView();
    const p = prop(); if (!p) return;
    if (p.pid !== lastPid) { lastPid = p.pid; if (M.edit && M.edit.d !== dom(p)) M.edit = null; M.confirm = null; M.err = null; if (!M.data[dom(p)]) load(p); else feed(p); render(true); }
    render(false); fixConnections();
  }
  setInterval(tick, 1500); setTimeout(tick, 500);
  window.SEOMON = { reload: () => { const p = prop(); if (p) load(p, true); } };
})();
