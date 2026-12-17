/* SEO OS — "Key metrics" scorecard for the Competitor Analysis menu (added 2026-10-26).
   Always shown above the agent's tabs, so the main metrics stay visible whichever tab is open.
   Also fixes table layout in that menu: the first column keeps a readable width (no one-letter-per-line wrapping),
   headers wrap instead of squeezing the cells, and wide tables scroll sideways.
   Reads the last saved run (comp_res:<pid>), PageSpeed results (comp_psi:<pid>) and the AI Answer Monitor runs
   (seoos_mon_runs:<pid>) from this browser; it makes no requests of its own. */
(function () {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ls = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
  const fN = (v) => (v == null || isNaN(v) ? '—' : nf.format(v));
  const fP = (v) => (v == null || isNaN(v) ? '—' : (v * 100).toFixed(0) + '%');
  const fMs = (v) => (v == null || isNaN(v) ? '—' : v >= 1000 ? (v / 1000).toFixed(1) + ' s' : Math.round(v) + ' ms');
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return String(u || ''); } };
  const st = document.createElement('style'); st.id = 'km-css';
  st.textContent = `#cp-km .km-tbl td.best{color:var(--so-ok,#1f7a4d);font-weight:600}#cp-km .km-tbl td.worst{color:var(--so-bad,#b3261e)}
#cp-km .km-tbl tr.g td{font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;color:var(--so-muted);font-weight:600;text-align:left;background:var(--so-soft,rgba(0,0,0,.03))}
#cp-km .km-tbl th:nth-child(2),#cp-km .km-tbl td:nth-child(2){background:color-mix(in srgb,var(--so-s1,#2482AB) 7%,transparent)}
#cp-km .km-sum{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 10px}#cp-km .km-sum span{border:1px solid var(--so-line);border-radius:999px;padding:3px 10px;font-size:12px}
#cp-km .km-src{font-size:10px;color:var(--so-muted);margin-left:4px}
#cp-root .gf-scroll{overflow-x:auto}#cp-root .gf-tbl{min-width:100%}
#cp-root .gf-tbl th{white-space:normal;vertical-align:bottom;line-height:1.3;min-width:72px}
#cp-root .gf-tbl td{vertical-align:top}
#cp-root .gf-tbl th:first-child,#cp-root .gf-tbl td:first-child{min-width:190px;max-width:340px;word-break:normal;overflow-wrap:anywhere}
#cp-hist .gf-tbl{min-width:1020px}#cp-hist .gf-tbl td:first-child{white-space:nowrap;min-width:170px}#cp-hist .gf-tbl td:first-child .gf-note{white-space:normal}
#cp-hist .gf-tbl td{white-space:nowrap}#cp-hist .gf-tbl td span{display:block;font-size:11px}
#cp-km .km-tbl{min-width:640px}`;
  document.head.appendChild(st);

  function aiRates(pid, mine, comps) {
    const runs = ls('seoos_mon_runs:' + pid, []).filter((r) => r && !r.error); if (!runs.length) return null;
    const id = runs[runs.length - 1].run_id; const last = runs.filter((r) => r.run_id === id); if (!last.length) return null;
    const hit = (r, d) => { const t = String(r.answer_excerpt || '').toLowerCase(); const cited = String(r.cited_domains || '').toLowerCase().split('|'); const named = String(r.competitors_mentioned || '').toLowerCase().split('|'); const s = d.split('.')[0]; return named.includes(d) || cited.some((x) => x === d || x.endsWith('.' + d)) || t.includes(d) || (s.length >= 5 && new RegExp('(^|[^a-z0-9])' + s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)').test(t)); };
    const out = {}; out[mine] = last.filter((r) => r.brand_mentioned).length / last.length;
    comps.forEach((d) => { out[d] = last.filter((r) => hit(r, d)).length / last.length; });
    return out;
  }
  function html(c) {
    const res = ls('comp_res:' + c.pid, null);
    if (!res || !res.data || !Array.isArray(res.data.rows) || !res.data.rows.length) return '';
    const rows = res.data.rows; const doms = rows.map((r) => host(r.url || r.input)); const me = doms[0];
    const ok = (r) => !r.error && r.status === 200;
    const psi = ls('comp_psi:' + c.pid, {}); const ps = (r) => psi[r.url] || psi[r.input] || null;
    const sem = res.sem && !res.sem.error ? res.sem : null;
    const auth = (d) => (sem && sem.authority ? sem.authority.find((a) => a.domain === d) : null) || {};
    const ov = (d) => (sem && sem.overview ? sem.overview.find((a) => a.domain === d) : null) || {};
    const ai = aiRates(c.pid, me, doms.slice(1));
    const bots = ['OAI-SearchBot', 'PerplexityBot', 'Claude-SearchBot', 'ChatGPT-User'];
    const score = { best: 0, worst: 0, n: 0 };
    const line = (label, f, opt) => {
      opt = opt || {};
      const vals = rows.map((r, i) => (r.error ? null : f(r, doms[i])));
      if (opt.hideEmpty && vals.every((v) => v == null)) return '';
      const nums = vals.map((v, i) => (typeof v === 'number' && ok(rows[i]) ? v : null)).filter((v) => v != null);
      let best = null, worst = null;
      if (opt.better && nums.length > 1) { best = opt.better === 'up' ? Math.max(...nums) : Math.min(...nums); worst = opt.better === 'up' ? Math.min(...nums) : Math.max(...nums); if (best === worst) best = worst = null; }
      if (best != null && typeof vals[0] === 'number' && ok(rows[0])) { score.n++; if (vals[0] === best) score.best++; else if (vals[0] === worst) score.worst++; }
      return `<tr><td title="${esc(opt.def || '')}">${esc(label)}${opt.src ? `<span class="km-src">${esc(opt.src)}</span>` : ''}</td>${vals.map((v, i) => {
        if (!ok(rows[i])) return '<td title="Page could not be fetched">—</td>';
        const cls = best != null && typeof v === 'number' && ok(rows[i]) ? (v === best ? 'best' : v === worst ? 'worst' : '') : '';
        return `<td class="${cls}">${opt.fmt ? opt.fmt(v, rows[i]) : v == null ? '—' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : esc(v)}</td>`;
      }).join('')}</tr>`;
    };
    const g = (t) => `<tr class="g"><td colspan="${rows.length + 1}">${esc(t)}</td></tr>`;
    const kw = rows.some((r) => r.kw);
    const body = [
      g('Content'),
      line('Words (main content)', (r) => r.words, { better: 'up', fmt: fN, src: 'page' }),
      line('H2 sections', (r) => r.h2Count, { better: 'up', src: 'page' }),
      line('Question headings', (r) => r.questionCount, { better: 'up', src: 'page', def: 'H2/H3 phrased as questions (AEO).' }),
      line('Lists + tables', (r) => (r.lists || 0) + (r.tables || 0), { better: 'up', src: 'page' }),
      line('Images without alt', (r) => r.imagesNoAlt, { better: 'down', src: 'page' }),
      g('On-page'),
      line('Title length', (r) => r.titleLen, { src: 'page', def: 'About 30–60 characters shows in full.' }),
      line('Meta description length', (r) => r.descLen, { src: 'page', def: 'About 120–155 characters.' }),
      line('H1 headings', (r) => r.h1Count, { src: 'page' }),
      kw ? line('Keyword in title / H1', (r) => (r.kw ? (r.kw.inTitle ? 'Title' : '') + (r.kw.inTitle && r.kw.inH1 ? ' + ' : '') + (r.kw.inH1 ? 'H1' : '') || 'No' : null), { src: 'page' }) : '',
      line('Internal links', (r) => r.internalLinks, { better: 'up', src: 'page' }),
      g('Technical & AI readiness'),
      line('HTML response time', (r) => r.ms, { better: 'down', fmt: fMs, src: 'page', def: 'One fetch from the server; indicative.' }),
      line('Structured data types', (r) => (r.schema || []).length, { better: 'up', src: 'page', fmt: (v, r) => (v ? v + ' (' + esc((r.schema || []).slice(0, 3).join(', ')) + ((r.schema || []).length > 3 ? '…' : '') + ')' : 'None') }),
      line('Canonical tag', (r) => !!r.canonical, { src: 'page' }),
      line('AI search crawlers allowed', (r) => { const b = (r.site && r.site.robots && r.site.robots.bots) || []; return b.length ? bots.filter((n) => { const x = b.find((y) => y.bot === n); return x && x.rule !== 'blocked'; }).length : null; }, { better: 'up', src: 'robots.txt', fmt: (v) => (v == null ? '—' : v + ' of ' + bots.length), def: 'OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot.' }),
      line('llms.txt', (r) => !!(r.site && r.site.llms && r.site.llms.found), { src: 'site' }),
      g('Speed & visibility'),
      line('PageSpeed score (mobile)', (r) => (ps(r) ? ps(r).score : null), { better: 'up', src: 'PSI', hideEmpty: true }),
      line('LCP (mobile)', (r) => (ps(r) ? ps(r).lcp : null), { better: 'down', fmt: fMs, src: 'PSI', hideEmpty: true }),
      ai ? line('AI answer mention rate', (r, d) => (ai[d] == null ? null : ai[d]), { better: 'up', fmt: fP, src: 'AI monitor' }) : '',
      sem ? line('Authority Score', (r, d) => (auth(d).ascore == null ? null : auth(d).ascore), { better: 'up', src: 'Semrush', hideEmpty: true }) : '',
      sem ? line('Referring domains', (r, d) => (auth(d).refdomains == null ? null : auth(d).refdomains), { better: 'up', fmt: fN, src: 'Semrush', hideEmpty: true }) : '',
      sem ? line('Organic keywords', (r, d) => (ov(d).keywords == null ? null : ov(d).keywords), { better: 'up', fmt: fN, src: 'Semrush', hideEmpty: true }) : '',
      sem ? line('Organic traffic (est.)', (r, d) => (ov(d).traffic == null ? null : ov(d).traffic), { better: 'up', fmt: fN, src: 'Semrush', hideEmpty: true }) : '',
    ].join('');
    const missing = [];
    if (!Object.keys(psi).length) missing.push('PageSpeed: use "Run PageSpeed" in the Side-by-side tab');
    if (!ai) missing.push('AI answer mentions: run the AI Answer Monitor');
    if (!sem) missing.push(res.sem && res.sem.error ? 'Semrush: ' + res.sem.error : 'Semrush (authority, backlinks, organic keywords): tick "Include Semrush data" and run again');
    const head = `<tr><th>Metric</th>${doms.map((d, i) => `<th>${i === 0 ? 'You · ' : ''}${esc(d)}</th>`).join('')}</tr>`;
    return `<div class="gf-card" id="cp-km"><div class="gf-h"><div><h3>Key metrics: you vs competitors<span class="gf-src">Live fetch</span>${ai ? '<span class="gf-src">AI monitor</span>' : ''}${sem ? '<span class="gf-src">Semrush</span>' : ''}</h3><p>From the last run (${esc(new Date(res.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}). Green = best, red = weakest where higher or lower is clearly better. Full details are in the tabs below.</p></div></div>
      ${score.n ? `<div class="km-sum"><span><b>${score.best}</b> of ${score.n} compared metrics: you lead</span><span><b>${score.worst}</b>: you trail</span><span><b>${score.n - score.best - score.worst}</b>: in between</span></div>` : ''}
      <div class="gf-scroll" style="max-height:none"><table class="gf-tbl km-tbl"><thead>${head}</thead><tbody>${body}</tbody></table></div>
      ${missing.length ? `<p class="gf-note">Not in this table yet: ${esc(missing.join(' · '))}.</p>` : ''}</div>`;
  }
  function place() {
    const X = window.SEO; if (!X || !X.S || X.S.section !== 'competitors') return;
    const r = document.getElementById('cp-r'); if (!r || !r.parentNode || !window.SEOGF) return;
    let c = null; try { c = window.SEOGF.ctx(); } catch (e) { c = null; } if (!c) return;
    const h = html(c);
    let el = document.getElementById('cp-km-wrap');
    if (!el) { el = document.createElement('div'); el.id = 'cp-km-wrap'; }
    if (el.parentNode !== r.parentNode || el.nextSibling !== r) r.parentNode.insertBefore(el, r);
    if (el.dataset.h !== h) { el.innerHTML = h; el.dataset.h = h; }
  }
  let t = 0;
  new MutationObserver((m) => { if (m.every((x) => x.target && x.target.closest && x.target.closest('#cp-km-wrap'))) return; clearTimeout(t); t = setTimeout(place, 80); }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(place, 1500);
})();
