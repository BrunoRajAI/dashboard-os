/* SEO OS — "Blog & Social" menu (added 2026-10-22). Needs gfirst.js (window.SEOGF) for the Google data calls.
   One sidebar item with two tabs:
   - Blog performance: pages whose URL contains the blog path (default /blog/, editable per property).
     Search Console (clicks, impressions, CTR, position, queries) joined with GA4 landing pages (all channels:
     sessions, engagement, key events, form fills).
   - Social performance: GA4 "Organic Social" channel only (Paid Social is excluded): sessions, engagement, new users,
     key events and form fills by network, top landing pages and the daily trend.
   Follower counts, reach and post engagement are not in GA4; they need the social platforms' own APIs.
   Period from the chart (added 2026-10-27): drag across the "Daily blog clicks" chart, or click a start day and an end
   day, then "Use as period" — the dashboard's date range is set to those days, so every Blog card and the downloaded
   report use them. "Back to previous period" restores the range that was set before.
   Blog in the reports (added 2026-10-27): "Download blog report" builds a self-contained HTML report of the Blog for the
   period on the chart (KPIs, daily clicks chart and table, top posts, top searches) and "Daily clicks CSV" exports the
   days. The dashboard's own HTML reports (report preview, download) get the same Blog section added automatically when
   they cover the period shown on the chart. */
(function () {
  'use strict';
  const KEY = 'social';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ls = { get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } } };
  const nf = (d) => new Intl.NumberFormat('en-US', { maximumFractionDigits: d });
  const fN = (v) => (v == null || isNaN(v) ? '—' : Math.abs(v) >= 100000 ? nf(1).format(v / 1000) + 'K' : nf(0).format(v));
  const fP = (v) => (v == null || isNaN(v) ? '—' : (v * 100).toFixed(1) + '%');
  const fPos = (v) => (v == null || isNaN(v) ? '—' : v.toFixed(1));
  const fSec = (v) => (v == null || isNaN(v) ? '—' : v >= 60 ? Math.floor(v / 60) + 'm ' + String(Math.round(v % 60)).padStart(2, '0') + 's' : Math.round(v) + 's');
  const div = (a, b) => (b ? a / b : null);
  const okd = (x) => x && x.ok;
  const lbl = (r) => { if (!r) return '—'; const f = (s) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); return f(r.start) + ' – ' + f(r.end); };
  const path = (u) => { let s = String(u || ''); try { if (/^https?:/i.test(s)) s = new URL(s).pathname; } catch (e) { /* keep */ } s = s.split('?')[0].split('#')[0] || '/'; return s.length > 1 ? s.replace(/\/+$/, '') : '/'; };
  const EV_AUTO = /(form|contact|lead|submit|quote|callrail|call_|phone|financ|request|enquir|inquir|book|appointment|demo)/i;
  const EV_SKIP = /^(form_start|page_view|session_start|first_visit|user_engagement|scroll|click|view_search_results|file_download|video_start|video_progress|video_complete)$/i;

  const css = `.bs-tabs{display:flex;gap:6px;margin-bottom:2px}.bs-tabs button{border:1px solid var(--so-line);background:var(--so-panel);color:inherit;border-radius:10px;padding:7px 14px;font:600 13px var(--font-anthropic-sans);cursor:pointer}
.bs-tabs button[aria-pressed="true"]{background:var(--so-s1,#2482AB);border-color:var(--so-s1,#2482AB);color:#fff}
.bs-chart svg{width:100%;height:170px;display:block}.bs-chart .lg{display:flex;gap:14px;font-size:11.5px;color:var(--so-muted);margin-top:4px}.bs-chart .lg i{display:inline-block;width:14px;height:0;border-top:2px solid var(--so-s1,#2482AB);vertical-align:middle;margin-right:5px}.bs-chart .lg i.b{border-top:2px dashed var(--so-mutedseries,#AEB8C0)}
.bs-path{display:flex;gap:6px;align-items:center;font-size:12px;color:var(--so-muted)}
.bs-chart svg[data-bs-pick]{cursor:crosshair;touch-action:none}.bs-chart .sel{fill:var(--so-s1,#2482AB);fill-opacity:.14;stroke:var(--so-s1,#2482AB);stroke-opacity:.5;stroke-dasharray:3 3;transition:x .08s ease,width .08s ease}
.bs-pick{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px;font-size:12px;color:var(--so-muted)}.bs-pick b{color:var(--so-ink,inherit)}
.bs-pick button{border:1px solid var(--so-line);background:var(--so-panel);color:inherit;border-radius:8px;padding:5px 10px;font:600 12px var(--font-anthropic-sans);cursor:pointer}
.bs-pick button.pri{background:var(--so-s1,#2482AB);border-color:var(--so-s1,#2482AB);color:#fff}`;
  const st = document.createElement('style'); st.id = 'bs-css'; st.textContent = css; document.head.appendChild(st);

  /* ---------- register the section (non-enumerable, so the report builder's section list is unchanged) ---------- */
  function register() {
    const X = window.SEO; if (!X || !X.SECTIONS || !X.act) return false;
    if (!Object.prototype.hasOwnProperty.call(X.SECTIONS, KEY)) {
      Object.defineProperty(X.SECTIONS, KEY, { enumerable: false, configurable: true, value: {
        label: 'Blog & Social', ix: '09', desc: 'Blog performance from Search Console and GA4, and organic social traffic from GA4 (paid social excluded).',
        need: () => [], render: () => '<div id="bs-root"><div class="gf-card"><div class="gf-empty">Loading from Google…</div></div></div>',
      } });
    }
    return true;
  }
  // sidebar: insert after GEO and renumber the items below it
  function navFix() {
    const nav = document.getElementById('so-nav'); if (!nav || !window.SEO || !window.SEO.SECTIONS[KEY]) return;
    if (!document.getElementById('nav-' + KEY)) {
      const after = document.getElementById('nav-geo');
      const b = document.createElement('button'); b.dataset.act = 'nav'; b.dataset.s = KEY; b.id = 'nav-' + KEY;
      b.innerHTML = '<span class="ix">09</span><span class="lb">Blog &amp; Social</span>';
      if (after && after.nextSibling) nav.insertBefore(b, after.nextSibling); else nav.appendChild(b);
      let n = 1; nav.querySelectorAll('button[data-s]').forEach((x) => { const ix = x.querySelector('.ix'); if (ix) ix.textContent = String(n).padStart(2, '0'); n++; });
    }
    const cur = window.SEO.S && window.SEO.S.section;
    nav.querySelectorAll('button[data-s]').forEach((b) => b.setAttribute('aria-current', b.dataset.s === cur ? 'page' : 'false'));
  }

  /* ---------- data ---------- */
  const G = () => window.SEOGF;
  const gq = (c, r, dims, extra) => (c.gsc && r ? G().load(Object.assign({ kind: 'gscr', id: c.gsc, start: r.start, end: r.end, dims, rowLimit: 5000 }, extra || {})) : null);
  const ga = (c, r, dims, metrics, extra) => (c.ga4 && r ? G().load(Object.assign({ kind: 'ga4r', id: c.ga4, start: r.start, end: r.end, dims, metrics, limit: 1000 }, extra || {})) : null);
  const blogPath = (c) => ls.get('bs_blogpath:' + c.pid, '/blog/');
  const UI = Object.assign({ tab: 'blog', bt: 'top' }, ls.get('bs_ui', {}));
  function formEvents(c, rows) {
    const saved = ls.get('seoos_formev:' + c.pid, null);
    if (saved && Array.isArray(saved.events)) return saved.events;
    return [...new Set((rows || []).map((r) => r.eventName))].filter((n) => EV_AUTO.test(n) && !EV_SKIP.test(n));
  }
  const errOf = (xs) => { const e = xs.find((x) => x && x.error); return e ? e.error : null; };
  const busy = (xs) => xs.some((x) => x && x.loading);

  /* ---------- renderers ---------- */
  function delta(cur, base, better) {
    if (cur == null || base == null) return '';
    if (!base) return cur ? '<span class="d gf-up">new</span>' : '';
    const v = (cur - base) / base; const dir = Math.abs(v) < 0.0005 ? 0 : v > 0 ? 1 : -1; const good = better === 'down' ? -dir : dir;
    return `<span class="d ${good > 0 ? 'gf-up' : good < 0 ? 'gf-dn' : 'gf-fl'}">${dir > 0 ? '▲ ' : dir < 0 ? '▼ ' : ''}${Math.abs(v * 100).toFixed(1)}%</span>`;
  }
  function deltaPos(cur, base) { if (cur == null || base == null) return ''; const v = cur - base; const dir = Math.abs(v) < 0.05 ? 0 : v > 0 ? 1 : -1; return `<span class="d ${dir < 0 ? 'gf-up' : dir > 0 ? 'gf-dn' : 'gf-fl'}">${v > 0 ? '+' : ''}${v.toFixed(1)}</span>`; }
  function deltaPp(cur, base) { if (cur == null || base == null) return ''; const v = (cur - base) * 100; const dir = Math.abs(v) < 0.05 ? 0 : v > 0 ? 1 : -1; return `<span class="d ${dir > 0 ? 'gf-up' : dir < 0 ? 'gf-dn' : 'gf-fl'}">${v > 0 ? '+' : ''}${v.toFixed(1)} pp</span>`; }
  const tile = (label, val, d, base, src, def) => `<div class="t" title="${esc(def + ' Source: ' + src + '.')}"><div class="l">${esc(label)}</div><b>${esc(val)}</b>${d || ''}<div class="s">${base != null ? 'Baseline ' + esc(base) + ' · ' : ''}${esc(src)}</div></div>`;
  const card = (id, title, sub, body, srcs) => `<div class="gf-card" id="${id}"><div class="gf-h"><div><h3>${esc(title)}${(srcs || []).map((s) => `<span class="gf-src">${esc(s)}</span>`).join('')}</h3>${sub ? `<p>${sub}</p>` : ''}</div></div>${body}</div>`;
  const empty = (m) => `<div class="gf-empty">${m}</div>`;
  const TABLES = {};
  function table(id, cols, rows, opts) {
    opts = opts || {}; TABLES[id] = { cols, rows };
    if (!rows.length) return empty(opts.none || 'No rows for this period.');
    const shown = rows.slice(0, opts.max || 100);
    return `<div class="gf-scroll"><table class="gf-tbl"><thead><tr>${cols.map((c) => `<th>${esc(c.h)}</th>`).join('')}</tr></thead><tbody>${shown.map((r) => `<tr>${cols.map((c) => `<td>${c.html ? c.html(r) : esc(c.f ? c.f(r) : r[c.k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <p class="gf-note">${rows.length > shown.length ? 'Showing ' + shown.length + ' of ' + fN(rows.length) + ' rows. ' : ''}<button class="gf-btn" data-bs-csv="${esc(id)}">Download CSV</button></p>`;
  }
  function bars(items) {
    const max = Math.max(1, ...items.map((x) => x.v || 0));
    return `<div class="gf-bars">${items.map((x) => `<div class="gf-bar"><span>${esc(x.l)}</span><span class="v">${esc(fN(x.v))}${x.sub ? `<small>${x.sub}</small>` : ''}</span><span class="tr"><i style="width:${((x.v || 0) / max) * 100}%"></i></span></div>`).join('')}</div>`;
  }
  // period picked on the Daily blog clicks chart: {a, b} day indexes (b null while waiting for the end click)
  const PICK = { a: null, b: null, dates: [], n: 2, prev: null, msg: '' };
  const GEO = { W: 600, H: 170, P: 26 };
  const fd = (s) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  function pickBar() {
    const D = PICK.dates; const lo = PICK.a == null ? null : Math.min(PICK.a, PICK.b == null ? PICK.a : PICK.b), hi = PICK.a == null ? null : Math.max(PICK.a, PICK.b == null ? PICK.a : PICK.b);
    const prev = PICK.prev ? `<button data-bs-act="pick-restore">Back to previous period (${esc(fd(PICK.prev.start))} – ${esc(fd(PICK.prev.end))})</button>` : '';
    if (lo == null) return `<div class="bs-pick">Drag across the chart, or click a start day and an end day, to use those days as the period for every Blog card and the report. ${prev}${PICK.msg ? ' <b>' + esc(PICK.msg) + '</b>' : ''}</div>`;
    if (PICK.b == null) return `<div class="bs-pick">Start <b>${esc(fd(D[lo]))}</b> — now click the end day. <button data-bs-act="pick-clear">Clear</button> ${prev}</div>`;
    return `<div class="bs-pick">Selected <b>${esc(fd(D[lo]))} – ${esc(fd(D[hi]))}</b> (${hi - lo + 1} day${hi === lo ? '' : 's'}) <button class="pri" data-bs-act="pick-apply">Use as period</button><button data-bs-act="pick-clear">Clear</button> ${prev}</div>`;
  }
  const xAt = (i) => GEO.P + (i * (GEO.W - GEO.P - 6)) / (PICK.n - 1);
  function selRect() {
    if (PICK.a == null) return '';
    const lo = Math.min(PICK.a, PICK.b == null ? PICK.a : PICK.b), hi = Math.max(PICK.a, PICK.b == null ? PICK.a : PICK.b);
    const half = (GEO.W - GEO.P - 6) / (PICK.n - 1) / 2; const x0 = Math.max(GEO.P, xAt(lo) - half), x1 = Math.min(GEO.W - 6, xAt(hi) + half);
    return `<rect class="sel" x="${x0.toFixed(1)}" y="4" width="${Math.max(2, x1 - x0).toFixed(1)}" height="${GEO.H - 22}" rx="3"/>`;
  }
  // daily line: period (solid) vs baseline (dashed), aligned by day number; with dates, a period can be picked on it
  function chart(cur, base, unit, dates) {
    if (!cur.length) return empty('No daily data for this period.');
    const W = 600, H = 170, P = 26, n = Math.max(cur.length, base.length, 2);
    const pick = Array.isArray(dates) && dates.length === cur.length && cur.length > 1;
    if (pick) { if (PICK.dates.join() !== dates.join()) { PICK.a = null; PICK.b = null; } PICK.dates = dates; PICK.n = n; }
    const max = Math.max(1, ...cur, ...base);
    const pt = (v, i) => (P + (i * (W - P - 6)) / (n - 1)).toFixed(1) + ',' + (H - 18 - (v / max) * (H - 30)).toFixed(1);
    const line = (a) => a.map(pt).join(' ');
    return `<div class="bs-chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Daily ${esc(unit)}${pick ? '. Drag across it to pick a period.' : ''}" ${pick ? 'data-bs-pick="1"' : ''}>${pick ? `<g class="selg">${selRect()}</g>` : ''}
      <line x1="${P}" x2="${W - 6}" y1="${H - 18}" y2="${H - 18}" stroke="var(--so-axis,#C3CDD5)"/><text x="2" y="14" font-size="10" fill="var(--so-muted)">${esc(fN(max))}</text><text x="2" y="${H - 20}" font-size="10" fill="var(--so-muted)">0</text>
      ${base.length ? `<polyline fill="none" stroke="var(--so-mutedseries,#AEB8C0)" stroke-width="1.6" stroke-dasharray="4 4" points="${line(base)}"/>` : ''}
      <polyline fill="none" stroke="var(--so-s1,#2482AB)" stroke-width="2.2" points="${line(cur)}"/></svg>
      <div class="lg"><span><i></i>Period</span>${base.length ? '<span><i class="b"></i>Baseline</span>' : ''}<span>Daily ${esc(unit)}</span></div>${pick ? pickBar() : ''}</div>`;
  }
  const dailyDates = (x, keyName) => (okd(x) ? x.rows.slice().sort((a, b) => (a[keyName] < b[keyName] ? -1 : 1)).map((r) => String(r[keyName]).slice(0, 10)) : []);
  const dailySeries = (x, k, keyName) => (okd(x) ? x.rows.slice().sort((a, b) => (a[keyName] < b[keyName] ? -1 : 1)).map((r) => r[k] || 0) : []);
  const baseNote = (c) => (c.cmp ? 'Baseline ' + esc(lbl(c.cmp)) + ' → period ' + esc(lbl(c.cur)) : 'Period ' + esc(lbl(c.cur)) + ' (no comparison selected)');

  /* ---------- Blog performance ---------- */
  function blog(c) {
    const bp = blogPath(c);
    const f = [{ dim: 'page', op: 'contains', expr: bp }];
    const pg = gq(c, c.cur, ['page'], { filters: f }), pgB = gq(c, c.cmp, ['page'], { filters: f });
    const dy = gq(c, c.cur, ['date'], { filters: f, rowLimit: 1000 }), dyB = gq(c, c.cmp, ['date'], { filters: f, rowLimit: 1000 });
    const qq = gq(c, c.cur, ['query'], { filters: f, rowLimit: 1000 });
    const lp = ga(c, c.cur, ['landingPage'], ['sessions', 'engagedSessions', 'keyEvents', 'userEngagementDuration', 'newUsers'], { limit: 10000 });
    const lpB = ga(c, c.cmp, ['landingPage'], ['sessions', 'engagedSessions', 'keyEvents', 'userEngagementDuration', 'newUsers'], { limit: 10000 });
    const lch = ga(c, c.cur, ['landingPage', 'sessionDefaultChannelGroup'], ['sessions'], { limit: 10000 });
    const ev = ga(c, c.cur, ['eventName'], ['eventCount', 'keyEvents'], { limit: 500 });
    const fe = okd(ev) ? formEvents(c, ev.rows) : null;
    const lf = fe && fe.length ? ga(c, c.cur, ['landingPage', 'eventName'], ['eventCount'], { events: fe, limit: 10000 }) : null;
    const lfB = fe && fe.length ? ga(c, c.cmp, ['landingPage', 'eventName'], ['eventCount'], { events: fe, limit: 10000 }) : null;

    const pathBox = `<div class="bs-path">Blog pages = URLs containing <input id="bs-bp" class="gf-q" value="${esc(bp)}" aria-label="Blog path" style="min-width:110px;width:130px"> <button class="gf-btn" data-bs-act="bp-save">Apply</button></div>`;
    if (!c.gsc && !c.ga4) return card('bs-blog', 'Blog performance', '', empty('Connect Google (button at the bottom of the page) and link GA4 and Search Console.'), []);
    const e = errOf([pg, lp]); if (e) return card('bs-blog', 'Blog performance', baseNote(c), pathBox + empty('<b>Could not load from Google.</b><br>' + esc(e)), ['Search Console', 'GA4']);
    if (busy([pg, lp]) || (c.gsc && !pg) || (c.ga4 && !lp)) return card('bs-blog', 'Blog performance', baseNote(c), pathBox + empty('Loading from Google…'), ['Search Console', 'GA4']);
    const needle = bp.toLowerCase(); const isBlog = (u) => (path(u).toLowerCase() + '/').includes(needle);

    // join GSC pages and GA4 landing pages by path
    const J = {};
    const get = (k) => (J[k] = J[k] || { page: k, clicks: 0, impressions: 0, pw: 0, bc: okd(pgB) ? 0 : null, bi: okd(pgB) ? 0 : null, bpw: 0, sessions: 0, engaged: 0, key: 0, eng: 0, bs: okd(lpB) ? 0 : null, forms: 0, inGsc: false });
    if (okd(pg)) pg.rows.forEach((r) => { const o = get(path(r.page)); o.clicks += r.clicks; o.impressions += r.impressions; o.pw += r.position * r.impressions; o.inGsc = true; });
    if (okd(pgB)) pgB.rows.forEach((r) => { const o = get(path(r.page)); o.bc += r.clicks; o.bi += r.impressions; o.bpw += r.position * r.impressions; });
    if (okd(lp)) lp.rows.filter((r) => isBlog(r.landingPage)).forEach((r) => { const o = get(path(r.landingPage)); o.sessions += r.sessions; o.engaged += r.engagedSessions; o.key += r.keyEvents; o.eng += r.userEngagementDuration; });
    if (okd(lpB)) lpB.rows.filter((r) => isBlog(r.landingPage)).forEach((r) => { const o = get(path(r.landingPage)); o.bs = (o.bs || 0) + r.sessions; });
    if (okd(lf)) lf.rows.filter((r) => isBlog(r.landingPage)).forEach((r) => { get(path(r.landingPage)).forms += r.eventCount; });
    const rows = Object.values(J).filter((o) => o.page !== '/' && (o.clicks || o.impressions || o.sessions || o.bc)).map((o) => Object.assign(o, { ctr: div(o.clicks, o.impressions), position: div(o.pw, o.impressions), bpos: div(o.bpw, o.bi), er: div(o.engaged, o.sessions), avg: div(o.eng, o.sessions) }));

    const sum = (k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
    const T = { clicks: sum('clicks'), impr: sum('impressions'), pw: sum('pw'), bc: okd(pgB) ? sum('bc') : null, bi: okd(pgB) ? sum('bi') : null, bpw: sum('bpw'), s: sum('sessions'), en: sum('engaged'), k: sum('key'), eng: sum('eng'), bs: okd(lpB) ? sum('bs') : null, forms: okd(lf) ? sum('forms') : null };
    const formsB = okd(lfB) ? lfB.rows.filter((r) => isBlog(r.landingPage)).reduce((a, r) => a + r.eventCount, 0) : null;
    const bEng = okd(lpB) ? lpB.rows.filter((r) => isBlog(r.landingPage)).reduce((a, r) => ({ s: a.s + r.sessions, e: a.e + r.engagedSessions, k: a.k + r.keyEvents }), { s: 0, e: 0, k: 0 }) : null;
    const orgS = okd(lch) ? lch.rows.filter((r) => isBlog(r.landingPage) && r.sessionDefaultChannelGroup === 'Organic Search').reduce((a, r) => a + r.sessions, 0) : null;
    const posts = rows.filter((r) => r.clicks > 0).length, postsB = okd(pgB) ? rows.filter((r) => r.bc > 0).length : null;
    const cmp = !!c.cmp;
    const tiles = [
      c.gsc ? tile('Blog clicks', fN(T.clicks), cmp ? delta(T.clicks, T.bc) : '', cmp ? fN(T.bc) : null, 'Search Console', 'Google web search clicks to blog URLs.') : '',
      c.gsc ? tile('Blog impressions', fN(T.impr), cmp ? delta(T.impr, T.bi) : '', cmp ? fN(T.bi) : null, 'Search Console', 'Times a blog URL appeared in Google web search.') : '',
      c.gsc ? tile('Blog CTR', fP(div(T.clicks, T.impr)), cmp ? deltaPp(div(T.clicks, T.impr), div(T.bc, T.bi)) : '', cmp ? fP(div(T.bc, T.bi)) : null, 'Search Console', 'Blog clicks ÷ blog impressions.') : '',
      c.gsc ? tile('Blog avg. position', fPos(div(T.pw, T.impr)), cmp ? deltaPos(div(T.pw, T.impr), div(T.bpw, T.bi)) : '', cmp ? fPos(div(T.bpw, T.bi)) : null, 'Search Console', 'Impression-weighted average position of blog URLs. Lower is better.') : '',
      c.gsc ? tile('Posts with clicks', fN(posts), cmp ? delta(posts, postsB) : '', cmp ? fN(postsB) : null, 'Search Console', 'Blog URLs with at least one click.') : '',
      c.ga4 ? tile('Blog sessions', fN(T.s), cmp ? delta(T.s, T.bs) : '', cmp ? fN(T.bs) : null, 'GA4', 'Sessions that started on a blog page, all channels.') : '',
      c.ga4 ? tile('Organic blog sessions', fN(orgS), '', null, 'GA4', 'Sessions that started on a blog page from Organic Search.') : '',
      c.ga4 ? tile('Blog engagement rate', fP(div(T.en, T.s)), cmp && bEng ? deltaPp(div(T.en, T.s), div(bEng.e, bEng.s)) : '', cmp && bEng ? fP(div(bEng.e, bEng.s)) : null, 'GA4', 'Engaged sessions ÷ sessions, blog landing pages.') : '',
      c.ga4 ? tile('Avg. engagement time', fSec(div(T.eng, T.s)), '', null, 'GA4', 'User engagement time ÷ sessions, blog landing pages.') : '',
      c.ga4 ? tile('Key events from blog', fN(T.k), cmp && bEng ? delta(T.k, bEng.k) : '', cmp && bEng ? fN(bEng.k) : null, 'GA4', 'Key events in sessions that started on a blog page.') : '',
      c.ga4 && fe ? tile('Form fills from blog', fN(T.forms), cmp ? delta(T.forms, formsB) : '', cmp ? fN(formsB) : null, 'GA4 events', 'Form-fill events (' + fe.join(', ') + ') in sessions that started on a blog page.') : '',
    ].join('');

    // insights (rule-based)
    const ins = [];
    const ch = (a, b) => (a != null && b ? (a - b) / b : null);
    const cc = ch(T.clicks, T.bc), ii = ch(T.impr, T.bi);
    if (cc != null && ii != null) {
      if (cc < -0.05 && ii < -0.05) ins.push(`<b>Blog visibility fell:</b> impressions ${fP(ii)} and clicks ${fP(cc)}. See the Declining tab for the posts behind it.`);
      else if (cc < -0.05) ins.push(`<b>Same visibility, fewer clicks:</b> clicks ${fP(cc)} while impressions held. Rewrite titles and meta descriptions on the Low CTR tab.`);
      else if (cc > 0.05) ins.push(`<b>Blog clicks grew ${fP(cc)}.</b> The Gaining tab shows which posts drove it.`);
    }
    const strike = rows.filter((r) => r.position > 3 && r.position <= 20 && r.impressions >= 100).length;
    if (strike) ins.push(`<b>${strike} post${strike === 1 ? '' : 's'} rank${strike === 1 ? 's' : ''} 4–20 with 100+ impressions</b>: the quickest wins with refreshed content and internal links.`);
    if (T.s && T.forms === 0) ins.push('<b>No form fills started on the blog.</b> Add a clear call to action or related-product links to top posts.');
    else if (T.s && T.forms != null) ins.push(`<b>Blog form-fill rate ${fP(div(T.forms, T.s))}</b> of blog sessions.`);
    const insHtml = ins.length ? `<ul class="gf-ins">${ins.map((x) => `<li>${x}</li>`).join('')}</ul><p class="gf-note">Rule-based reading of the numbers above, not a diagnosis.</p>` : '';

    const head = card('bs-blog', 'Blog performance', baseNote(c), `<div class="gf-h" style="margin:0 0 10px">${pathBox}</div><div class="gf-kp">${tiles}</div>${insHtml}`, [c.gsc ? 'Search Console' : null, c.ga4 ? 'GA4' : null].filter(Boolean));
    const dDates = dailyDates(dy, 'date'), dCur = dailySeries(dy, 'clicks', 'date'), dBase = dailySeries(dyB, 'clicks', 'date');
    TABLES['blog-daily'] = { cols: [{ h: 'Date', k: 'd' }, { h: 'Blog clicks', k: 'v' }].concat(c.cmp ? [{ h: 'Baseline day', k: 'bd' }, { h: 'Baseline clicks', k: 'bv' }] : []), rows: dDates.map((d, i) => ({ d, v: dCur[i], bd: (okd(dyB) ? dailyDates(dyB, 'date')[i] : '') || '', bv: dBase[i] == null ? '' : dBase[i] })) };
    BLOGREP = okd(pg) || okd(lp) ? {
      domain: c.domain, name: c.p && c.p.name, path: bp, cur: c.cur, cmp: c.cmp, gsc: !!c.gsc, ga4: !!c.ga4, fe, at: new Date().toISOString(),
      T, posts, postsB, orgS, bEng, formsB,
      rows: rows.slice().sort((a, b) => b.clicks - a.clicks || b.sessions - a.sessions).slice(0, 25),
      queries: okd(qq) ? qq.rows.slice(0, 25) : [],
      daily: okd(dy) ? dDates.map((d, i) => ({ d, v: dCur[i] })) : [], base: okd(dyB) ? dailyDates(dyB, 'date').map((d, i) => ({ d, v: dBase[i] })) : [],
    } : BLOGREP;
    const repBar = `<div class="bs-pick"><button class="pri" data-bs-act="bp-report">Download blog report (HTML)</button><button data-bs-csv="blog-daily">Daily clicks CSV</button><span>For ${esc(lbl(c.cur))}. The dashboard's HTML reports for this period include this Blog section too.</span></div>`;
    const trend = c.gsc ? card('bs-blog-trend', 'Daily blog clicks', baseNote(c), errOf([dy]) ? empty(esc(errOf([dy]))) : busy([dy]) ? empty('Loading…') : chart(dCur, dBase, 'clicks', dDates) + repBar, ['Search Console']) : '';

    // posts table
    let list = rows.slice();
    const tabsDef = [['top', 'Top posts'], ['gain', 'Gaining'], ['decl', 'Declining'], ['ctr', 'Low CTR'], ['new', 'New in search'], ['conv', 'Converting']];
    if (UI.bt === 'gain') list = list.filter((r) => r.bc != null && r.clicks > r.bc).sort((a, b) => (b.clicks - b.bc) - (a.clicks - a.bc));
    else if (UI.bt === 'decl') list = list.filter((r) => r.bc != null && r.clicks < r.bc).sort((a, b) => (a.clicks - a.bc) - (b.clicks - b.bc));
    else if (UI.bt === 'ctr') list = list.filter((r) => r.impressions >= 300 && r.position != null && r.position <= 10).sort((a, b) => a.ctr - b.ctr);
    else if (UI.bt === 'new') list = list.filter((r) => r.inGsc && okd(pgB) && !r.bi).sort((a, b) => b.impressions - a.impressions);
    else if (UI.bt === 'conv') list = list.filter((r) => r.forms > 0 || r.key > 0).sort((a, b) => b.forms - a.forms || b.key - a.key);
    else list.sort((a, b) => b.clicks - a.clicks || b.sessions - a.sessions);
    const tabs = `<div class="gf-tabs" role="group">${tabsDef.map(([v, l]) => `<button data-bs-bt="${v}" aria-pressed="${UI.bt === v}">${esc(l)}</button>`).join('')}</div>`;
    const tbl = table('blog-posts', [
      { h: 'Post', k: 'page' },
      { h: 'Clicks (base)', f: (r) => fN(r.bc) }, { h: 'Clicks', f: (r) => fN(r.clicks) },
      { h: 'Change', html: (r) => (r.bc == null ? '—' : delta(r.clicks, r.bc) || '—'), raw: (r) => (r.bc == null ? '' : r.clicks - r.bc) },
      { h: 'Impressions', f: (r) => fN(r.impressions) }, { h: 'CTR', f: (r) => fP(r.ctr) }, { h: 'Position', f: (r) => fPos(r.position) },
      { h: 'Sessions', f: (r) => fN(r.sessions) }, { h: 'Engagement rate', f: (r) => fP(r.er) }, { h: 'Avg. time', f: (r) => fSec(r.avg) },
      { h: 'Key events', f: (r) => fN(r.key) }, { h: 'Form fills', f: (r) => (fe ? fN(r.forms) : '—') },
    ], list, { none: 'No blog posts match this view.' });
    const posts2 = card('bs-blog-posts', 'Blog posts', `${baseNote(c)} · Search Console pages joined with GA4 landing pages (all channels) by URL path`, `<div class="gf-h" style="margin:0 0 8px">${tabs}</div>${tbl}<p class="gf-note">Low CTR = 300+ impressions at position 10 or better. New in search = impressions this period and none in the baseline. Search Console reads the first 5,000 blog URLs; GA4 the first 10,000 landing pages.</p>`, ['Search Console', 'GA4']);

    const qrows = okd(qq) ? qq.rows.slice(0, 200) : [];
    const queries = c.gsc ? card('bs-blog-q', 'Searches that bring people to the blog', 'Period ' + esc(lbl(c.cur)), okd(qq) ? table('blog-queries', [{ h: 'Query', k: 'query' }, { h: 'Clicks', f: (r) => fN(r.clicks) }, { h: 'Impressions', f: (r) => fN(r.impressions) }, { h: 'CTR', f: (r) => fP(r.ctr) }, { h: 'Position', f: (r) => fPos(r.position) }], qrows, { max: 50 }) : empty(errOf([qq]) ? esc(errOf([qq])) : 'Loading…'), ['Search Console']) : '';
    return head + trend + posts2 + queries;
  }

  /* ---------- Blog in the reports ---------- */
  let BLOGREP = null; // last Blog figures computed for the property and period on screen
  const sameP = (a, b) => (!a && !b) || (a && b && a.start === b.start && a.end === b.end);
  function repChart(daily, base) {
    const W = 760, H = 220, L = 46, R = 12, T = 12, B = 28;
    const vals = daily.concat(base).map((x) => x.v).filter((v) => v != null); if (!vals.length) return '<p class="muted">No daily data in this period.</p>';
    const hi = Math.max(1, ...vals) * 1.08, n = Math.max(daily.length, base.length, 2);
    const X = (i) => L + (i / (n - 1)) * (W - L - R), Y = (v) => H - B - (v / hi) * (H - T - B);
    const path = (a) => a.map((x, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(x.v || 0).toFixed(1)).join('');
    const ticks = [0, 1, 2, 3].map((k) => (hi * k) / 3);
    const xs = [0, Math.floor((daily.length - 1) / 2), daily.length - 1].filter((v, i, a) => v >= 0 && a.indexOf(v) === i);
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Blog clicks by day" style="font-family:Arial,sans-serif">${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="#ece6db"/><text x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}" font-size="11" fill="#6b7280" text-anchor="end">${esc(fN(v))}</text>`).join('')}
      ${base.length ? `<path d="${path(base)}" fill="none" stroke="#b9b4aa" stroke-width="1.6" stroke-dasharray="4 4"/>` : ''}<path d="${path(daily)}" fill="none" stroke="#2f5d9e" stroke-width="2.4" stroke-linejoin="round"/>
      ${xs.map((i) => `<text x="${X(i).toFixed(1)}" y="${H - 8}" font-size="11" fill="#6b7280" text-anchor="${i === 0 ? 'start' : i === daily.length - 1 ? 'end' : 'middle'}">${esc(fd(daily[i].d).replace(/, \d{4}$/, ''))}</text>`).join('')}</svg>
      <div style="display:flex;gap:16px;font-size:12px;color:#5d6576;margin:2px 0 8px"><span><i style="display:inline-block;width:16px;border-top:2.4px solid #2f5d9e;vertical-align:middle;margin-right:6px"></i>Blog clicks, period</span>${base.length ? '<span><i style="display:inline-block;width:16px;border-top:2.4px dashed #b9b4aa;vertical-align:middle;margin-right:6px"></i>Baseline</span>' : ''}</div>`;
  }
  function blogSection(B) {
    const T = B.T, cmp = !!B.cmp;
    const pct = (a, b) => (a == null || b == null || !b ? '' : ' (' + (a >= b ? '+' : '−') + Math.abs(((a - b) / b) * 100).toFixed(1) + '%)');
    const kp = [
      B.gsc ? ['Blog clicks', fN(T.clicks), cmp ? fN(T.bc) + pct(T.clicks, T.bc) : '—'] : null,
      B.gsc ? ['Blog impressions', fN(T.impr), cmp ? fN(T.bi) + pct(T.impr, T.bi) : '—'] : null,
      B.gsc ? ['Blog CTR', fP(div(T.clicks, T.impr)), cmp ? fP(div(T.bc, T.bi)) : '—'] : null,
      B.gsc ? ['Blog avg. position', fPos(div(T.pw, T.impr)), cmp ? fPos(div(T.bpw, T.bi)) : '—'] : null,
      B.gsc ? ['Posts with clicks', fN(B.posts), cmp ? fN(B.postsB) : '—'] : null,
      B.ga4 ? ['Blog sessions (all channels)', fN(T.s), cmp ? fN(T.bs) + pct(T.s, T.bs) : '—'] : null,
      B.ga4 ? ['Organic blog sessions', fN(B.orgS), '—'] : null,
      B.ga4 ? ['Blog engagement rate', fP(div(T.en, T.s)), cmp && B.bEng ? fP(div(B.bEng.e, B.bEng.s)) : '—'] : null,
      B.ga4 ? ['Key events from blog', fN(T.k), cmp && B.bEng ? fN(B.bEng.k) : '—'] : null,
      B.ga4 && B.fe ? ['Form fills from blog', fN(T.forms), cmp ? fN(B.formsB) : '—'] : null,
    ].filter(Boolean);
    const tb = (head, rows) => `<table style="width:100%;border-collapse:collapse;font-size:13px;margin:8px 0 4px"><thead><tr>${head.map((h, i) => `<th style="text-align:${i ? 'right' : 'left'};padding:7px 9px;border-bottom:1px solid #ece6db;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#5d6576">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v, i) => `<td style="text-align:${i ? 'right' : 'left'};padding:7px 9px;border-bottom:1px solid #ece6db${i ? ';white-space:nowrap' : ';word-break:break-all'}">${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    return `<section id="blog-perf" style="margin-top:28px"><h2>Blog performance</h2>
      <p class="muted small" style="color:#5d6576;font-size:12px">Blog pages = URLs containing ${esc(B.path)} · period ${esc(lbl(B.cur))}${cmp ? ' · baseline ' + esc(lbl(B.cmp)) : ''} · Search Console (Google web search) and GA4 (sessions that started on a blog page).</p>
      ${tb(['Metric', 'Period', cmp ? 'Baseline' : ''].filter(Boolean), kp.map((k) => (cmp ? k : k.slice(0, 2))))}
      ${B.daily.length ? `<h3>Daily blog clicks</h3>${repChart(B.daily, B.base)}` : ''}
      ${B.rows.length ? `<h3>Top blog posts</h3>${tb(['Post', 'Clicks'].concat(cmp ? ['Baseline'] : []).concat(['Impressions', 'CTR', 'Position']).concat(B.ga4 ? ['Sessions', 'Key events'] : []), B.rows.map((r) => [r.page, fN(r.clicks)].concat(cmp ? [fN(r.bc)] : []).concat([fN(r.impressions), fP(r.ctr), fPos(r.position)]).concat(B.ga4 ? [fN(r.sessions), fN(r.key)] : [])))}` : ''}
      ${B.queries.length ? `<h3>Searches that bring people to the blog</h3>${tb(['Query', 'Clicks', 'Impressions', 'CTR', 'Position'], B.queries.map((q) => [q.query, fN(q.clicks), fN(q.impressions), fP(q.ctr), fPos(q.position)]))}` : ''}
      ${B.daily.length ? `<details><summary style="cursor:pointer;font-size:13px">Daily figures</summary>${tb(['Date', 'Blog clicks'], B.daily.map((x) => [x.d, fN(x.v)]))}</details>` : ''}
      </section>`;
  }
  function blogReport(B) {
    const title = 'Blog performance report';
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} — ${esc(B.name || B.domain)}</title>
<style>body{margin:0;background:#f7f4ee;color:#1d2433;font:14px/1.55 -apple-system,"Segoe UI",Roboto,Arial,sans-serif}.wrap{max-width:960px;margin:0 auto;padding:32px 28px 60px}h1{font:400 30px Georgia,serif;margin:0}h2{font:400 22px Georgia,serif;margin:22px 0 10px}h3{font-size:14px;margin:18px 0 6px}table{background:#fffdf9}.meta{color:#5d6576;font-size:12.5px}footer{margin-top:36px;border-top:1px solid #e3ddd2;padding-top:12px;font-size:12px;color:#5d6576}@media print{body{background:#fff}.wrap{padding:0}table,svg{break-inside:avoid}}</style></head><body><div class="wrap">
<header style="border-bottom:1px solid #e3ddd2;padding-bottom:14px"><h1>${esc(title)}</h1><div class="meta">${esc(B.name || '')} · ${esc(B.domain)} · period ${esc(lbl(B.cur))}${B.cmp ? ' · baseline ' + esc(lbl(B.cmp)) : ''} · generated ${esc(new Date().toLocaleString())}</div></header>
${blogSection(B).replace('<h2>Blog performance</h2>', '')}
<footer>Dashboard OS · Search Console figures are Google web search clicks and impressions to blog URLs (first 5,000 URLs); GA4 figures are sessions that started on a blog page (first 10,000 landing pages). Period chosen on the Daily blog clicks chart.</footer></div></body></html>`;
  }
  // add the Blog section to the dashboard's own HTML reports (download Blob and preview iframe) for the same period
  const isDashReport = (h) => typeof h === 'string' && h.length < 8e6 && /<\/body>/i.test(h) && !/id="blog-perf"/.test(h) && /<header>/.test(h) && /(Sources &amp; method|Sources & method|SEO OS|Dashboard OS|seo-report)/.test(h);
  function inject(h) {
    try {
      if (!isDashReport(h) || !BLOGREP || !(BLOGREP.daily.length || BLOGREP.rows.length)) return h;
      const P = window.dash && window.dash.params ? window.dash.params() : null; if (!P || !sameP(BLOGREP.cur, { start: P.start, end: P.end })) return h;
      const sec = blogSection(BLOGREP);
      return /<footer/.test(h) ? h.replace(/<footer/, sec + '\n<footer') : h.replace(/<\/body>/i, sec + '</body>');
    } catch (e) { return h; }
  }
  if (!window.Blob._bs) {
    const OB = window.Blob;
    const NB = function (parts, opts) { try { if (opts && /text\/html/.test(opts.type || '') && Array.isArray(parts) && parts.every((x) => typeof x === 'string')) parts = [inject(parts.join(''))]; } catch (e) { /* keep */ } return new OB(parts, opts); };
    NB.prototype = OB.prototype; NB._bs = true; window.Blob = NB;
  }
  try {
    const d = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'srcdoc');
    if (d && d.set && !d.set._bs) { const set = function (v) { return d.set.call(this, inject(v)); }; set._bs = true; Object.defineProperty(HTMLIFrameElement.prototype, 'srcdoc', { configurable: true, enumerable: d.enumerable, get: d.get, set }); }
  } catch (e) { /* preview stays as is */ }

  /* ---------- Social performance (Organic Social only) ---------- */
  const NETS = [['Facebook', /facebook|^fb$|fb\.me/], ['Instagram', /instagram|^ig$/], ['LinkedIn', /linkedin|lnkd\.in/], ['X (Twitter)', /twitter|^t\.co$|^x\.com$|^x$/], ['YouTube', /youtube|youtu\.be/], ['Pinterest', /pinterest|pin\.it/], ['Reddit', /reddit/], ['TikTok', /tiktok/], ['Quora', /quora/], ['Threads', /threads\.net/]];
  const net = (s) => { const x = String(s || '').toLowerCase(); const m = NETS.find(([, re]) => re.test(x)); return m ? m[0] : 'Other (' + (x || 'not set') + ')'; };
  function social(c) {
    if (!c.ga4) return card('bs-social', 'Social performance', '', empty('No GA4 property is linked to this property. Use the Google button at the bottom of the page.'), ['GA4']);
    const M = ['sessions', 'engagedSessions', 'keyEvents', 'newUsers', 'userEngagementDuration'];
    const src = ga(c, c.cur, ['sessionSource'], M, { channel: 'Organic Social', limit: 500 }), srcB = ga(c, c.cmp, ['sessionSource'], M, { channel: 'Organic Social', limit: 500 });
    const dy = ga(c, c.cur, ['date'], ['sessions'], { channel: 'Organic Social', limit: 400 }), dyB = ga(c, c.cmp, ['date'], ['sessions'], { channel: 'Organic Social', limit: 400 });
    const lp = ga(c, c.cur, ['landingPage'], ['sessions', 'engagedSessions', 'keyEvents'], { channel: 'Organic Social', limit: 1000 });
    const all = ga(c, c.cur, ['sessionDefaultChannelGroup'], ['sessions', 'engagedSessions', 'keyEvents', 'totalRevenue', 'newUsers'], { limit: 100 });
    const allB = ga(c, c.cmp, ['sessionDefaultChannelGroup'], ['sessions', 'engagedSessions', 'keyEvents', 'totalRevenue', 'newUsers'], { limit: 100 });
    const ev = ga(c, c.cur, ['eventName'], ['eventCount', 'keyEvents'], { limit: 500 });
    const fe = okd(ev) ? formEvents(c, ev.rows) : null;
    const fs = fe && fe.length ? ga(c, c.cur, ['sessionSource', 'eventName'], ['eventCount'], { channel: 'Organic Social', events: fe, limit: 2000 }) : null;
    const fsB = fe && fe.length ? ga(c, c.cmp, ['sessionSource', 'eventName'], ['eventCount'], { channel: 'Organic Social', events: fe, limit: 2000 }) : null;
    const e = errOf([src]); if (e) return card('bs-social', 'Social performance', baseNote(c), empty('<b>Could not load from GA4.</b><br>' + esc(e)), ['GA4']);
    if (busy([src]) || !src) return card('bs-social', 'Social performance', baseNote(c), empty('Loading from GA4…'), ['GA4']);

    const agg = (x) => { const o = {}; if (okd(x)) x.rows.forEach((r) => { const k = net(r.sessionSource); const a = (o[k] = o[k] || { net: k, sessions: 0, engaged: 0, key: 0, newUsers: 0, eng: 0, forms: 0, sources: new Set() }); a.sessions += r.sessions || 0; a.engaged += r.engagedSessions || 0; a.key += r.keyEvents || 0; a.newUsers += r.newUsers || 0; a.eng += r.userEngagementDuration || 0; a.sources.add(r.sessionSource); }); return o; };
    const A = agg(src), B = c.cmp && okd(srcB) ? agg(srcB) : null;
    if (okd(fs)) fs.rows.forEach((r) => { const k = net(r.sessionSource); if (A[k]) A[k].forms += r.eventCount; });
    const formsB = okd(fsB) ? fsB.rows.reduce((a, r) => a + r.eventCount, 0) : null;
    const rows = Object.values(A).sort((a, b) => b.sessions - a.sessions);
    const S = (o, k) => (o ? Object.values(o).reduce((a, r) => a + r[k], 0) : null);
    const s = S(A, 'sessions'), sB = S(B, 'sessions');
    const tot = okd(all) ? all.rows.reduce((a, r) => a + r.sessions, 0) : null, totB = okd(allB) ? allB.rows.reduce((a, r) => a + r.sessions, 0) : null;
    const paid = okd(all) ? (all.rows.find((r) => r.sessionDefaultChannelGroup === 'Paid Social') || {}).sessions || 0 : null;
    const cmp = !!c.cmp;
    const tiles = [
      tile('Organic social sessions', fN(s), cmp ? delta(s, sB) : '', cmp ? fN(sB) : null, 'GA4', 'Sessions in the Organic Social channel (paid social excluded).'),
      tile('Engagement rate', fP(div(S(A, 'engaged'), s)), cmp && B ? deltaPp(div(S(A, 'engaged'), s), div(S(B, 'engaged'), sB)) : '', cmp && B ? fP(div(S(B, 'engaged'), sB)) : null, 'GA4', 'Engaged sessions ÷ sessions, Organic Social.'),
      tile('New users', fN(S(A, 'newUsers')), cmp && B ? delta(S(A, 'newUsers'), S(B, 'newUsers')) : '', cmp && B ? fN(S(B, 'newUsers')) : null, 'GA4', 'First-time users arriving from organic social.'),
      tile('Key events', fN(S(A, 'key')), cmp && B ? delta(S(A, 'key'), S(B, 'key')) : '', cmp && B ? fN(S(B, 'key')) : null, 'GA4', 'GA4 key events in Organic Social sessions.'),
      fe ? tile('Form fills', fN(okd(fs) ? S(A, 'forms') : null), cmp ? delta(okd(fs) ? S(A, 'forms') : null, formsB) : '', cmp ? fN(formsB) : null, 'GA4 events', 'Form-fill events (' + fe.join(', ') + ') in Organic Social sessions.') : '',
      tile('Share of all sessions', fP(div(s, tot)), cmp ? deltaPp(div(s, tot), div(sB, totB)) : '', cmp ? fP(div(sB, totB)) : null, 'GA4', 'Organic social sessions ÷ all sessions.'),
      tile('Avg. engagement time', fSec(div(S(A, 'eng'), s)), '', null, 'GA4', 'User engagement time ÷ sessions, Organic Social.'),
    ].join('');
    const ins = [];
    const top = rows[0];
    if (top && s) ins.push(`<b>${esc(top.net)}</b> sends ${fP(div(top.sessions, s))} of organic social sessions.`);
    const best = rows.filter((r) => r.sessions >= 30).sort((a, b) => div(b.engaged, b.sessions) - div(a.engaged, a.sessions))[0];
    if (best && best !== top) ins.push(`<b>${esc(best.net)}</b> has the highest engagement rate (${fP(div(best.engaged, best.sessions))}) among networks with 30+ sessions.`);
    if (cmp && sB) { const v = (s - sB) / sB; if (Math.abs(v) >= 0.1) ins.push(`<b>Organic social sessions ${v > 0 ? 'up' : 'down'} ${fP(Math.abs(v))}</b> versus the baseline.`); }
    if (paid) ins.push(`${fN(paid)} Paid Social sessions in this period are <b>excluded</b> from every figure on this tab.`);
    const insHtml = ins.length ? `<ul class="gf-ins">${ins.map((x) => `<li>${x}</li>`).join('')}</ul>` : '';
    const head = card('bs-social', 'Social performance (organic)', baseNote(c), `<div class="gf-kp">${tiles}</div>${insHtml}`, ['GA4']);
    const netCard = card('bs-social-net', 'Sessions by network', baseNote(c), rows.length ? bars(rows.slice(0, 12).map((r) => ({ l: r.net, v: r.sessions, sub: 'eng. ' + fP(div(r.engaged, r.sessions)) + ' · key events ' + fN(r.key) + (B ? ' · ' + (delta(r.sessions, B[r.net] ? B[r.net].sessions : 0) || '') : '') }))) + table('social-networks', [{ h: 'Network', k: 'net' }, { h: 'Sources', f: (r) => [...r.sources].slice(0, 4).join(', ') }, { h: 'Sessions (base)', f: (r) => fN(B ? (B[r.net] ? B[r.net].sessions : 0) : null) }, { h: 'Sessions', f: (r) => fN(r.sessions) }, { h: 'Change', html: (r) => (B ? delta(r.sessions, B[r.net] ? B[r.net].sessions : 0) || '—' : '—') }, { h: 'Engagement rate', f: (r) => fP(div(r.engaged, r.sessions)) }, { h: 'New users', f: (r) => fN(r.newUsers) }, { h: 'Key events', f: (r) => fN(r.key) }, { h: 'Form fills', f: (r) => (fe ? fN(r.forms) : '—') }], rows) : empty('No organic social sessions in this period.'), ['GA4']);
    const trend = card('bs-social-trend', 'Daily organic social sessions', baseNote(c), errOf([dy]) ? empty(esc(errOf([dy]))) : busy([dy]) ? empty('Loading…') : chart(dailySeries(dy, 'sessions', 'date'), dailySeries(dyB, 'sessions', 'date'), 'sessions'), ['GA4']);
    const lpRows = okd(lp) ? lp.rows.map((r) => ({ page: path(r.landingPage), sessions: r.sessions, er: div(r.engagedSessions, r.sessions), key: r.keyEvents })) : [];
    const pages = card('bs-social-pages', 'Pages people land on from social', 'Period ' + esc(lbl(c.cur)), okd(lp) ? table('social-pages', [{ h: 'Landing page', k: 'page' }, { h: 'Sessions', f: (r) => fN(r.sessions) }, { h: 'Engagement rate', f: (r) => fP(r.er) }, { h: 'Key events', f: (r) => fN(r.key) }], lpRows, { max: 50 }) : empty('Loading…'), ['GA4']);
    const note = `<p class="gf-note">GA4 session default channel group = Organic Social; Paid Social is excluded. Networks are grouped from session source (for example l.facebook.com and m.facebook.com count as Facebook). Followers, reach and post engagement are not in GA4; they need each platform's own API.</p>`;
    return head + netCard + trend + pages + note;
  }

  /* ---------- placement ---------- */
  let lastSig = '', lastHtml = '';
  let drag = null; // period being dragged on the Daily blog clicks chart
  function fill(force) {
    if (!register()) return;
    if (drag) return; // never re-render the chart under the pointer while a period is being dragged
    navFix();
    const X = window.SEO; if (!X.S || X.S.section !== KEY) return;
    const root = document.getElementById('bs-root'); if (!root || !G() || !G().ctx) return;
    let c = null; try { c = G().ctx(); } catch (e) { c = null; }
    if (!c) return;
    let html;
    try {
      const tabs = `<div class="bs-tabs" role="tablist"><button data-bs-tab="blog" aria-pressed="${UI.tab === 'blog'}">Blog performance</button><button data-bs-tab="social" aria-pressed="${UI.tab === 'social'}">Social performance</button></div>`;
      html = `<div class="gf-wrap">${tabs}${UI.tab === 'social' ? social(c) : blog(c)}</div>`;
    } catch (e) { html = `<div class="gf-card"><div class="gf-empty">This panel hit an error: ${esc(e.message)}</div></div>`; }
    if (!force && root.dataset.sig === html.length + ':' + html.slice(-300) && root.firstChild) return;
    const focus = document.activeElement && document.activeElement.id === 'bs-bp' ? document.activeElement.value : null;
    root.innerHTML = html; root.dataset.sig = html.length + ':' + html.slice(-300);
    if (focus != null) { const i = document.getElementById('bs-bp'); if (i) { i.value = focus; i.focus(); } }
  }
  let tm = 0;
  new MutationObserver(() => { clearTimeout(tm); tm = setTimeout(fill, 40); }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(fill, 800);

  // open #social directly
  const boot = setInterval(() => {
    if (!register()) return; clearInterval(boot); navFix();
    if (location.hash.replace('#', '') === KEY && window.SEO.S.section !== KEY) { try { window.SEO.act.show_section(KEY, { noUndo: true }); window.SEO.render(); } catch (e) { /* ignore */ } }
  }, 200);

  document.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('[data-bs-tab],[data-bs-bt],[data-bs-act],[data-bs-csv]'); if (!t) return;
    if (t.dataset.bsAct === 'bp-report') {
      if (!BLOGREP) return;
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([blogReport(BLOGREP)], { type: 'text/html' })); a.download = 'blog-report-' + BLOGREP.domain + '-' + BLOGREP.cur.start + '-to-' + BLOGREP.cur.end + '.html'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800); return;
    }
    if (t.dataset.bsAct === 'pick-clear') { PICK.a = null; PICK.b = null; PICK.msg = ''; fill(true); return; }
    if (t.dataset.bsAct === 'pick-apply' || t.dataset.bsAct === 'pick-restore') {
      let r;
      if (t.dataset.bsAct === 'pick-apply') {
        if (PICK.a == null || PICK.b == null) return;
        const lo = Math.min(PICK.a, PICK.b), hi = Math.max(PICK.a, PICK.b); r = { start: PICK.dates[lo], end: PICK.dates[hi] };
        try { const p = window.dash && window.dash.params ? window.dash.params() : null; if (p && p.start && p.end) PICK.prev = { start: p.start, end: p.end }; } catch (e) { /* ignore */ }
      } else { r = PICK.prev; PICK.prev = null; }
      let res = null; try { res = window.SEO.act.set_date_range(r); } catch (e) { res = { ok: false, msg: e.message }; }
      PICK.a = null; PICK.b = null; PICK.msg = res && res.ok === false ? (res.msg || 'The period could not be changed.') : '';
      try { window.SEO.render(); } catch (e) { /* the dashboard re-renders on its own */ }
      fill(true); return;
    }
    if (t.dataset.bsTab) { UI.tab = t.dataset.bsTab; ls.set('bs_ui', UI); fill(); return; }
    if (t.dataset.bsBt) { UI.bt = t.dataset.bsBt; ls.set('bs_ui', UI); fill(); return; }
    if (t.dataset.bsAct === 'bp-save') {
      const c = G() && G().ctx(); const i = document.getElementById('bs-bp'); if (!c || !i) return;
      let v = i.value.trim() || '/blog/'; if (!v.startsWith('/')) v = '/' + v; ls.set('bs_blogpath:' + c.pid, v.slice(0, 80)); fill(); return;
    }
    if (t.dataset.bsCsv) {
      const tb = TABLES[t.dataset.bsCsv]; if (!tb) return;
      const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      const csv = tb.cols.map((c) => q(c.h)).join(',') + '\n' + tb.rows.map((r) => tb.cols.map((c) => q(c.raw ? c.raw(r) : c.f ? c.f(r) : r[c.k])).join(',')).join('\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = t.dataset.bsCsv + '.csv'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    }
  });
  // picking a period on the Daily blog clicks chart: drag, or click a start day then an end day
  const dayAt = (svg, ev) => { const b = svg.getBoundingClientRect(); const x = ((ev.clientX - b.left) / Math.max(1, b.width)) * GEO.W; const i = Math.round(((x - GEO.P) * (PICK.n - 1)) / (GEO.W - GEO.P - 6)); return Math.max(0, Math.min(PICK.dates.length - 1, i)); };
  document.addEventListener('pointerdown', (e) => {
    const svg = e.target.closest && e.target.closest('svg[data-bs-pick]'); if (!svg || !PICK.dates.length) return;
    e.preventDefault(); const i = dayAt(svg, e); drag = { svg, start: i, moved: false };
    try { svg.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  });
  document.addEventListener('pointermove', (e) => {
    if (!drag) return; const i = dayAt(drag.svg, e); if (i !== drag.start) drag.moved = true; if (!drag.moved) return;
    PICK.a = drag.start; PICK.b = i; const g = drag.svg.querySelector('.selg'); if (g) g.innerHTML = selRect();
  });
  document.addEventListener('pointerup', (e) => {
    if (!drag) return; const live = document.querySelector('svg[data-bs-pick]') || drag.svg; const i = dayAt(live, e); const d = drag; drag = null;
    if (d.moved) { PICK.a = d.start; PICK.b = i; }
    else if (PICK.a != null && PICK.b == null) PICK.b = i; // second click = end day
    else { PICK.a = i; PICK.b = null; } // first click = start day
    PICK.msg = ''; fill(true);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && PICK.a != null && document.querySelector('svg[data-bs-pick]')) { PICK.a = null; PICK.b = null; fill(true); } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target && e.target.id === 'bs-bp') { const b = document.querySelector('[data-bs-act="bp-save"]'); if (b) b.click(); } });
})();
