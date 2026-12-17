/* SEO OS — GA4 traffic by channel (all traffic, split by session default channel group) + periods + form-fill events.
   window.SEOCH:
   - periods: understands "Q3 2026 vs Q2 2026", "Jul–Sep 2026 vs Apr–Jun 2026", "July 2026 vs September 2026", ISO date ranges,
     "last quarter", QoQ / MoM / YoY, and applies them to the dashboard; keeps the comparison (baseline) earlier than the
     selected period so every change reads in time order (baseline → period).
   - channels: GA4 sessions, active/new users, engaged sessions, engagement time, key events and revenue per channel for the
     selected and comparison periods (one row per channel, so users are never summed across days).
   - form fills: GA4 event counts per channel × event name; the events that count as "form fills" are chosen per property
     (auto-detected from event names until someone confirms them).
   Used by the Overview card, assistant charts, the report builder (report.js) and the Claude snapshot (ai.js). */
(function () {
  'use strict';
  const SEO = () => window.SEO;
  const ready = () => !!(SEO() && SEO().S && SEO().curModel && window.dash && SEO().render);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ls = { get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } } };
  const nf = (d) => new Intl.NumberFormat('en-US', { maximumFractionDigits: d });
  const fN = (v) => (v == null ? '—' : Math.abs(v) >= 100000 ? nf(1).format(v / 1000) + 'K' : nf(0).format(v));
  const fPct = (v) => (v == null ? '—' : (v * 100).toFixed(1) + '%');
  const fMoney = (v) => (v == null ? '—' : '$' + nf(0).format(v));
  const fSec = (v) => (v == null ? '—' : v.toFixed(1) + ' sec');
  const COLORS = ['#2f5d9e', '#3f8a6b', '#c07a2c', '#8a5aa8', '#b5485a', '#4a8fa8', '#7d7a3a', '#8d6e63'];
  const OTHER = '#a8a29a';
  const CHANNELS = ['Organic Search', 'Organic Social', 'AI Assistant', 'Direct', 'Referral', 'Paid Search', 'Paid Social', 'Email', 'Organic Video', 'Organic Shopping', 'Paid Shopping', 'Paid Video', 'Display', 'Cross-network', 'Affiliates', 'Audio', 'SMS', 'Mobile Push Notifications', 'Paid Other', 'Unassigned'];
  const css = `
#ov-channels .ch-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px}
.ch-share{display:flex;flex-direction:column;gap:6px;font-size:11.5px;color:var(--color-fg-muted)}
.ch-share .row{display:grid;grid-template-columns:86px 1fr;gap:8px;align-items:center}
.ch-share .st{display:flex;height:14px;border-radius:4px;overflow:hidden;background:var(--so-soft,rgba(0,0,0,.05))}
.ch-share .st i{display:block;height:100%;transform-origin:left;animation:chgrow .6s ease-out both}
.so[data-motion="off"] .ch-share .st i{animation:none}
@keyframes chgrow{from{transform:scaleX(0)}}
@media (prefers-reduced-motion:reduce){.ch-share .st i,.ch-bar .t i{animation:none!important}}
.ch-leg{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:11.5px;color:var(--color-fg-muted)}
.ch-leg span{display:inline-flex;align-items:center;gap:5px}.ch-leg b{display:inline-block;width:9px;height:9px;border-radius:2px}
.ch-bars{display:flex;flex-direction:column;gap:7px}
.ch-bar{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 10px;font-size:12.5px}
.ch-bar .l{display:flex;align-items:center;gap:6px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.ch-bar .l b{width:9px;height:9px;border-radius:2px;flex:none}
.ch-bar .v{text-align:right;font-variant-numeric:tabular-nums}.ch-bar .v small{color:var(--color-fg-muted);margin-left:6px}
.ch-bar .t{grid-column:1/-1;height:6px;border-radius:3px;background:var(--so-soft,rgba(0,0,0,.05));overflow:hidden}
.ch-bar .t i{display:block;height:100%;border-radius:3px;transform-origin:left;animation:chgrow .6s ease-out both}
.so[data-motion="off"] .ch-bar .t i{animation:none}
.ch-up{color:var(--color-ok)}.ch-down{color:var(--color-bad)}
.ch-tbl{width:100%;border-collapse:collapse;font-size:12.5px}
.ch-tbl th{text-align:right;padding:6px 8px;border-bottom:1px solid var(--so-line,var(--color-border-line));font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--color-fg-muted);font-weight:600;white-space:nowrap}
.ch-tbl td{text-align:right;padding:6px 8px;border-bottom:1px solid var(--so-line,var(--color-border-line));font-variant-numeric:tabular-nums;white-space:nowrap}
.ch-tbl th:first-child,.ch-tbl td:first-child{text-align:left}
.ch-scroll{overflow-x:auto}
.ch-link{border:0;background:none;padding:0;color:var(--so-s1,#2f5d9e);font:inherit;cursor:pointer;text-decoration:underline}
#ch-ev-modal{position:fixed;inset:0;z-index:1004;display:grid;place-items:center;background:rgba(20,23,29,.45);padding:16px}
#ch-ev-modal .box{width:min(620px,100%);max-height:86vh;display:flex;flex-direction:column;background:var(--color-panel,#fff);color:var(--color-fg,#1d2433);border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.3);overflow:hidden}
#ch-ev-modal .hd{padding:14px 16px;border-bottom:1px solid var(--so-line,var(--color-border-line))}
#ch-ev-modal .hd b{font:400 18px var(--font-anthropic-serif)}#ch-ev-modal .hd p{margin:4px 0 0;font-size:12.5px;color:var(--color-fg-muted)}
#ch-ev-modal .bd{overflow:auto;padding:8px 16px}
#ch-ev-modal label{display:grid;grid-template-columns:20px 1fr auto;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid var(--so-line,var(--color-border-line));font-size:13px}
#ch-ev-modal label small{color:var(--color-fg-muted)}
#ch-ev-modal .ft{display:flex;gap:8px;justify-content:flex-end;padding:12px 16px;border-top:1px solid var(--so-line,var(--color-border-line))}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  /* ---------- dates & periods ---------- */
  const iso = (d) => d.toISOString().slice(0, 10);
  const D = (s) => new Date(s + 'T00:00:00Z');
  const addDays = (s, n) => { const x = D(s); x.setUTCDate(x.getUTCDate() + n); return iso(x); };
  const monthEnd = (y, m) => iso(new Date(Date.UTC(y, m + 1, 0))); // m: 0-11
  const monthStart = (y, m) => iso(new Date(Date.UTC(y, m, 1)));
  const yesterday = () => addDays(iso(new Date()), -1);
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  const mIdx = (s) => MONTHS.indexOf(String(s).toLowerCase().slice(0, 3));
  const yr = (s) => (s == null ? null : s.length === 2 ? 2000 + +s : +s);
  const fullMonths = (r) => r.start.slice(8) === '01' && r.end === monthEnd(+r.end.slice(0, 4), +r.end.slice(5, 7) - 1);
  function shiftMonths(r, n) {
    const a = D(r.start), b = D(r.end);
    if (fullMonths(r)) return { start: monthStart(a.getUTCFullYear(), a.getUTCMonth() + n), end: monthEnd(b.getUTCFullYear(), b.getUTCMonth() + n) };
    const x = new Date(a); x.setUTCMonth(x.getUTCMonth() + n); const y = new Date(b); y.setUTCMonth(y.getUTCMonth() + n);
    return { start: iso(x), end: iso(y) };
  }
  const monthsIn = (r) => { const a = D(r.start), b = D(r.end); return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() + 1; };
  const prevPeriod = (r) => (fullMonths(r) ? shiftMonths(r, -monthsIn(r)) : (() => { const n = Math.round((D(r.end) - D(r.start)) / 864e5) + 1; return { start: addDays(r.start, -n), end: addDays(r.start, -1) }; })());
  const quarter = (y, q) => ({ start: monthStart(y, (q - 1) * 3), end: monthEnd(y, q * 3 - 1) });
  const lbl = (r) => (r ? D(r.start).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) + ' – ' + D(r.end).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—');

  // Find period expressions in a request, in the order they are written.
  function parsePeriods(text) {
    const t = String(text || '');
    const found = []; const taken = [];
    const free = (a, b) => !taken.some(([x, y]) => a < y && b > x);
    const add = (m, mk) => { const a = m.index, b = a + m[0].length; if (!free(a, b)) return; const r = mk(m); if (!r) return; taken.push([a, b]); found.push(Object.assign({ at: a, raw: m[0] }, r)); };
    const scan = (re, mk) => { let m; re.lastIndex = 0; while ((m = re.exec(t))) add(m, mk); };
    const years = (t.match(/\b20\d{2}\b/g) || []).map(Number); const defYear = years.length ? years[0] : null;
    // ISO ranges
    scan(/(\d{4}-\d{2}-\d{2})\s*(?:to|through|until|–|—|-|\.\.)\s*(\d{4}-\d{2}-\d{2})/gi, (m) => ({ start: m[1], end: m[2] }));
    // day ranges: "Jul 1 – Sep 30, 2026", "April 1 to June 30 2026"
    scan(new RegExp('\\b' + MON + '\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s*(\\d{4})?\\s*(?:–|—|-|to|through|until)\\s*' + MON + '\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s*(\\d{4})?', 'gi'), (m) => {
      const a = mIdx(m[1]), b = mIdx(m[4]); if (a < 0 || b < 0) return null;
      const yb = yr(m[6]) || yr(m[3]) || defYear || +yesterday().slice(0, 4), ya = yr(m[3]) || (a > b ? yb - 1 : yb);
      const pad = (n) => String(n).padStart(2, '0');
      return { start: ya + '-' + pad(a + 1) + '-' + pad(+m[2]), end: yb + '-' + pad(b + 1) + '-' + pad(+m[5]) };
    });
    // day-first ranges: "1 Jul – 30 Sep 2026", "1Jul– 30 Sep", "1st April to 30th June"
    scan(new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*' + MON + '\\.?,?\\s*(\\d{4})?\\s*(?:–|—|-|to|through|until)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*' + MON + '\\.?,?\\s*(\\d{4})?', 'gi'), (m) => {
      const a = mIdx(m[2]), b = mIdx(m[5]); if (a < 0 || b < 0) return null;
      const yb = yr(m[6]) || yr(m[3]) || defYear || +yesterday().slice(0, 4), ya = yr(m[3]) || (a > b ? yb - 1 : yb);
      const pad = (n) => String(n).padStart(2, '0');
      return { start: ya + '-' + pad(a + 1) + '-' + pad(+m[1]), end: yb + '-' + pad(b + 1) + '-' + pad(+m[4]) };
    });
    // month ranges: "Jul–Sep 2026", "July to September 2026", "Apr 2026 - Jun 2026"
    scan(new RegExp('\\b' + MON + '\\.?\\s*(\\d{4})?\\s*(?:–|—|-|to|through|until)\\s*' + MON + '\\.?\\s*(\\d{4}|\\d{2}\\b)?', 'gi'), (m) => {
      const a = mIdx(m[1]), b = mIdx(m[3]); if (a < 0 || b < 0) return null;
      const yb = yr(m[4]) || yr(m[2]) || null, ya = yr(m[2]) || (yb != null ? (a > b ? yb - 1 : yb) : null);
      return { start: monthStart(ya, a), end: monthEnd(yb != null ? yb : ya, b), year: ya == null, ma: a, mb: b };
    });
    // quarters: "Q3 2026", "Q2", "Q3'26", "Q3 FY2026"
    scan(/\bQ([1-4])(?:\s*(?:FY)?\s*'?(\d{4}|\d{2}\b))?/gi, (m) => { const q = +m[1]; const y = yr(m[2]); return { q, start: null, end: null, year: y == null, y }; });
    // single months: "July 2026", "September" ("may" only with a year)
    scan(new RegExp('\\b' + MON + '\\.?(?:\\s+(\\d{4}))?\\b', 'gi'), (m) => {
      const a = mIdx(m[1]); if (a < 0) return null; if (/^may$/i.test(m[1]) && !m[2]) return null;
      const y = yr(m[2]); return { ma: a, mb: a, single: true, year: y == null, y };
    });
    found.sort((x, y) => x.at - y.at);
    const yd = yesterday();
    // resolve missing years: use the year written elsewhere, else the most recent past occurrence
    const out = [];
    found.forEach((f) => {
      let r;
      const pickYear = (mk) => { if (defYear != null) return mk(defYear); let y = +yd.slice(0, 4); while (mk(y).start > yd) y--; return mk(y); };
      if (f.q) r = f.y != null ? quarter(f.y, f.q) : pickYear((y) => quarter(y, f.q));
      else if (f.single) r = f.y != null ? { start: monthStart(f.y, f.ma), end: monthEnd(f.y, f.ma) } : pickYear((y) => ({ start: monthStart(y, f.ma), end: monthEnd(y, f.ma) }));
      else if (f.year) r = pickYear((y) => ({ start: monthStart(f.ma > f.mb ? y - 1 : y, f.ma), end: monthEnd(y, f.mb) }));
      else r = { start: f.start, end: f.end };
      if (!r || !r.start || r.start > r.end) return;
      const last = out[out.length - 1];
      if (last && r.start >= last.start && r.end <= last.end) return; // "Q2 2026 (Apr–Jun)", "Q3 (1 Jul – 30 Sep)" → one period
      out.push({ start: r.start, end: r.end, raw: f.raw, kind: f.q ? 'quarter' : f.single ? 'month' : 'range' });
    });
    // relative quarters when nothing explicit
    if (!out.length) {
      const y = +yd.slice(0, 4), q = Math.floor((+yd.slice(5, 7) - 1) / 3) + 1;
      if (/\b(last|previous|prior) quarter\b/i.test(t)) { const lq = q === 1 ? quarter(y - 1, 4) : quarter(y, q - 1); out.push(Object.assign(lq, { kind: 'quarter', raw: 'last quarter' })); }
      else if (/\b(this quarter|quarter to date|qtd)\b/i.test(t)) out.push(Object.assign(quarter(y, q), { kind: 'quarter', raw: 'this quarter' }));
    }
    if (!out.length) return null;
    let cur = out[0], cmp = out[1] || null;
    if (!cmp) {
      if (/\b(yoy|year[- ]over[- ]year|same period last year|vs\.? last year|compared (to|with) last year)\b/i.test(t)) cmp = { start: (+cur.start.slice(0, 4) - 1) + cur.start.slice(4), end: (+cur.end.slice(0, 4) - 1) + cur.end.slice(4) };
      else if (/\b(qoq|quarter[- ]over[- ]quarter|previous quarter|prior quarter)\b/i.test(t) || cur.kind === 'quarter') cmp = shiftMonths(cur, -3);
      else if (/\b(mom|month[- ]over[- ]month|previous month|prior month)\b/i.test(t) || cur.kind === 'month') cmp = shiftMonths(cur, -1);
      else if (/\b(vs\.?|versus|compared|comparison|previous period|prior period)\b/i.test(t)) cmp = prevPeriod(cur);
    }
    const notes = [];
    const clamp = (r, name) => { if (!r) return r; if (r.start > yd) return null; if (r.end > yd) { notes.push(name + ' ends ' + r.end + ', after the last full day of data, so it stops at ' + yd + '.'); return { start: r.start, end: yd }; } return { start: r.start, end: r.end }; };
    const full = cur;
    cur = clamp(cur, 'The period'); cmp = clamp(cmp, 'The comparison');
    if (cur && cmp && cur.end !== full.end) { // partial period: compare the same number of days
      const n = Math.round((D(cur.end) - D(cur.start)) / 864e5); const e = addDays(cmp.start, n);
      if (e < cmp.end) { cmp = { start: cmp.start, end: e }; notes.push('The comparison is cut to the same ' + (n + 1) + ' days so both periods are the same length.'); }
    }
    if (!cur) return null;
    return { cur, cmp, notes };
  }

  const act = (name, arg) => { try { const r = SEO().act[name](arg) || {}; return r.ok !== false; } catch (e) { return false; } };
  // Keep the comparison (baseline) before the selected period so changes read baseline → period.
  function ensureChronological() {
    if (!ready()) return null;
    const P = window.dash.params();
    if (!P.cmp_start || !P.cmp_end || P.cmp_start <= P.end) return null;
    const cur = { start: P.start, end: P.end }, cmp = { start: P.cmp_start, end: P.cmp_end };
    if (act('set_date_range', cmp) && act('set_comparison', { mode: 'custom', start: cur.start, end: cur.end })) return 'Swapped the periods so the earlier one (' + lbl(cur) + ') is the baseline and changes read in time order.';
    return null;
  }
  // Apply the periods written in a request. Returns {applied, notes[]}.
  function applyPeriods(text) {
    const p = parsePeriods(text); if (!p || !ready()) return { applied: false, notes: [] };
    let cur = p.cur, cmp = p.cmp;
    if (cmp && cmp.start > cur.end) { const x = cur; cur = cmp; cmp = x; p.notes.push('Ordered the periods by date: ' + lbl(cmp) + ' is the baseline and ' + lbl(cur) + ' is the period.'); }
    const notes = p.notes.slice();
    if (!act('set_date_range', { start: cur.start, end: cur.end })) { notes.push('Could not set the period ' + lbl(cur) + '.'); return { applied: false, notes }; }
    notes.unshift('Period: ' + lbl(cur));
    if (cmp) { if (act('set_comparison', { mode: 'custom', start: cmp.start, end: cmp.end })) notes.splice(1, 0, 'Baseline (comparison): ' + lbl(cmp)); else notes.push('Could not set the comparison ' + lbl(cmp) + '.'); }
    const sw = ensureChronological(); if (sw) notes.push(sw);
    try { SEO().render(); } catch (e) { /* ignore */ }
    return { applied: true, notes, cur, cmp };
  }

  /* ---------- data ---------- */
  const cache = new Map(); // key → {rows, at} | {error, t} | {loading: Promise}
  function ga4Id() {
    if (!ready()) return null;
    const p = SEO().curModel.prop; if (!p) return null;
    const map = ls.get('seoos_gmap', {});
    const id = (map[p.pid] && map[p.pid].ga4) || p.ga4 || null;
    if (!id || !/^(properties\/)?\d+$/.test(String(id))) return null;
    return 'properties/' + String(id).replace(/^properties\//, '');
  }
  const pid = () => (ready() && SEO().curModel.prop ? SEO().curModel.prop.pid : null);
  function ranges() {
    const P = window.dash.params();
    return { cur: { start: P.start, end: P.end }, cmp: P.cmp_start && P.cmp_end ? { start: P.cmp_start, end: P.cmp_end } : null };
  }
  const key = (kind, id, r) => kind + '|' + id + '|' + r.start + '|' + r.end;
  function load(kind, id, r) {
    const k = key(kind, id, r); const c = cache.get(k);
    if (c && (c.rows || (c.error && Date.now() - c.t < 60000))) return Promise.resolve(c);
    if (c && c.loading) return c.loading;
    const pr = fetch('/api/google/data', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, id, start: r.start, end: r.end }) })
      .then((x) => x.json().then((j) => { if (!x.ok) throw new Error(j.error || 'HTTP ' + x.status); return { rows: j.rows || [], cut: !!j.cut, at: j.retrievedAt }; }))
      .catch((e) => ({ error: e.message, t: Date.now() }))
      .then((o) => { cache.set(k, o); return o; });
    cache.set(k, { loading: pr });
    return pr;
  }
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-act="refresh"]')) { cache.clear(); setTimeout(placeCard, 300); } }, true);
  const peek = (kind, id, r) => { const c = r && cache.get(key(kind, id, r)); return c && (c.rows || c.error) ? c : null; };

  /* ---------- form-fill events ---------- */
  const EV_AUTO = /(form|contact|lead|submit|quote|callrail|call_|phone|financ|request|enquir|inquir|book|appointment|demo)/i;
  const EV_SKIP = /^(form_start|page_view|session_start|first_visit|user_engagement|scroll|click|view_search_results|file_download|video_start|video_progress|video_complete)$/i;
  const evKey = (p) => 'seoos_formev:' + p;
  function formConfig(evRows) {
    const saved = ls.get(evKey(pid()), null);
    if (saved && Array.isArray(saved.events)) return { events: saved.events, confirmed: true };
    const names = [...new Set((evRows || []).map((r) => r.event))].filter((n) => EV_AUTO.test(n) && !EV_SKIP.test(n));
    return { events: names, confirmed: false };
  }
  const wantsForms = (t) => /form[- ]?fills?|form submi|form events?|forms? filled|enquir|inquir|contact forms?/i.test(String(t || ''));

  /* ---------- summary ---------- */
  const ZERO = () => ({ sessions: 0, users: 0, new_users: 0, engaged: 0, key_events: 0, revenue: 0, engagement_sec: 0, forms: 0 });
  function byChannel(rows, evRows, events) {
    const a = {};
    (rows || []).forEach((r) => { const o = (a[r.channel] = a[r.channel] || Object.assign({ channel: r.channel }, ZERO())); ['sessions', 'users', 'new_users', 'engaged', 'key_events', 'revenue', 'engagement_sec'].forEach((k) => (o[k] += +r[k] || 0)); });
    if (evRows && events) { const set = new Set(events); evRows.forEach((r) => { if (!set.has(r.event)) return; const o = (a[r.channel] = a[r.channel] || Object.assign({ channel: r.channel }, ZERO())); o.forms += +r.count || 0; }); }
    return a;
  }
  const derive = (o) => Object.assign(o, { engagement_rate: o.sessions ? o.engaged / o.sessions : null, avg_engagement_sec: o.sessions ? o.engagement_sec / o.sessions : null, conv_rate: o.sessions ? o.key_events / o.sessions : null, form_rate: o.sessions ? o.forms / o.sessions : null });
  // opts: {channels: [names] | null, curEv, cmpEv, events}
  function summarize(cur, cmp, opts) {
    opts = opts || {};
    const A = byChannel(cur, opts.curEv, opts.events), B = cmp ? byChannel(cmp, opts.cmpEv, opts.events) : null;
    const all = [...new Set(Object.keys(A).concat(B ? Object.keys(B) : []))];
    const pick = opts.channels && opts.channels.length ? all.filter((c) => opts.channels.some((x) => x.toLowerCase() === c.toLowerCase())) : all;
    const tot = (S) => { const o = ZERO(); pick.forEach((c) => { const x = S[c]; if (x) Object.keys(o).forEach((k) => (o[k] += x[k] || 0)); }); return derive(o); };
    const T = tot(A), PT = B ? tot(B) : null;
    const list = pick.map((ch) => {
      const a = derive(Object.assign({ channel: ch }, ZERO(), A[ch] || {})), b = B ? derive(Object.assign({ channel: ch }, ZERO(), B[ch] || {})) : null;
      return { channel: ch, cur: a, prev: b, share: T.sessions ? a.sessions / T.sessions : null, prev_share: b && PT.sessions ? b.sessions / PT.sessions : null, form_share: T.forms ? a.forms / T.forms : null, prev_form_share: b && PT.forms ? b.forms / PT.forms : null, conv_share: T.key_events ? a.key_events / T.key_events : null, prev_conv_share: b && PT.key_events ? b.key_events / PT.key_events : null };
    }).sort((x, y) => y.cur.sessions - x.cur.sessions || (y.prev ? y.prev.sessions : 0) - (x.prev ? x.prev.sessions : 0));
    return { channels: list, total: T, prevTotal: PT, focus: opts.channels && opts.channels.length ? pick : null, missing: opts.channels ? opts.channels.filter((c) => !all.some((x) => x.toLowerCase() === c.toLowerCase())) : [] };
  }
  const pctCh = (a, b) => (b ? (a - b) / b : null);

  // load channels (+ events when asked) for the selected and comparison periods
  async function ensure(opts) {
    opts = opts || {};
    const id = ga4Id(); if (!id) return { linked: false };
    const R = ranges();
    const jobs = [load('ga4ch', id, R.cur), R.cmp ? load('ga4ch', id, R.cmp) : Promise.resolve(null)];
    if (opts.events) jobs.push(load('ga4ev', id, R.cur), R.cmp ? load('ga4ev', id, R.cmp) : Promise.resolve(null));
    const [a, b, ea, eb] = await Promise.all(jobs);
    return state(id, R, a, b, ea, eb, opts);
  }
  function state(id, R, a, b, ea, eb, opts) {
    opts = opts || {};
    if (!a) return { linked: true, loading: true, id, R };
    if (a.error) return { linked: true, error: a.error, id, R };
    let form = null;
    if (ea) {
      if (ea.error) form = { error: ea.error };
      else { const cfg = formConfig(ea.rows.concat(eb && eb.rows ? eb.rows : [])); form = { events: cfg.events, confirmed: cfg.confirmed, available: [...new Set(ea.rows.concat(eb && eb.rows ? eb.rows : []).map((r) => r.event))], evCur: ea.rows, evCmp: eb && eb.rows ? eb.rows : null }; }
    }
    const hasCmp = !!(b && b.rows);
    const sum = summarize(a.rows, hasCmp ? b.rows : null, { channels: opts.channels, curEv: form && form.evCur, cmpEv: form && form.evCmp, events: form && form.events });
    return { linked: true, id, R, at: a.at, cmpError: b && b.error ? b.error : null, sum, hasCmp, form, focus: opts.channels || null };
  }
  function now() {
    const id = ga4Id(); if (!id) return { linked: false };
    const R = ranges(); const a = peek('ga4ch', id, R.cur), b = R.cmp ? peek('ga4ch', id, R.cmp) : null;
    const ea = peek('ga4ev', id, R.cur), eb = R.cmp ? peek('ga4ev', id, R.cmp) : null;
    if (!a) { ensure().then(() => { if (ready()) placeCard(); }); return { linked: true, loading: true, id, R }; }
    return state(id, R, a, b, ea, eb, {});
  }
  // channels named in a request ("Organic Search + Organic Social + AI Assistant")
  function channelsIn(text) {
    const t = ' ' + String(text || '').toLowerCase().replace(/[-_]/g, ' ') + ' ';
    return CHANNELS.filter((c) => { const n = c.toLowerCase().replace(/-/g, ' '); return new RegExp('\\b' + n.replace(/ /g, '\\s+') + '\\b').test(t) || (n === 'ai assistant' && /\bai assistants?\b|\bai (search|referrals?|chat)\b|\bchatgpt\b/.test(t)); });
  }

  // compact form for Claude (metrics only)
  function snap(s) {
    s = s || now(); if (!s.linked) return { status: 'GA4 not linked to this property' };
    if (s.loading) return { status: 'loading' };
    if (s.error) return { status: 'error: ' + s.error };
    const r4 = (v) => (v == null ? null : Math.round(v * 10000) / 10000);
    const m = (o) => (o ? { sessions: o.sessions, active_users: o.users, new_users: o.new_users, engaged_sessions: o.engaged, engagement_rate: r4(o.engagement_rate), avg_engagement_sec: o.avg_engagement_sec == null ? null : Math.round(o.avg_engagement_sec * 10) / 10, key_events: o.key_events, key_event_rate: r4(o.conv_rate), form_fills: s.form && !s.form.error ? o.forms : undefined, form_fill_rate: s.form && !s.form.error ? r4(o.form_rate) : undefined, revenue: Math.round(o.revenue * 100) / 100 } : null);
    return {
      source: 'GA4 Data API (live), all traffic, dimension sessionDefaultChannelGroup',
      baseline_period: s.hasCmp ? s.R.cmp : null, period: s.R.cur,
      how_to_read: 'baseline = comparison period (earlier); change = period minus baseline. Active users are summed across channels and can double-count people.',
      channels_in_scope: s.sum.focus || 'all', form_fill_events: s.form && !s.form.error ? { events: s.form.events, confirmed_by_user: s.form.confirmed } : 'not loaded (key events are GA4 key events of any type)',
      totals: { period: m(s.sum.total), baseline: m(s.sum.prevTotal) },
      channels: s.sum.channels.slice(0, 20).map((c) => ({ channel: c.channel, period: m(c.cur), baseline: m(c.prev), sessions_change_pct: c.prev ? r4(pctCh(c.cur.sessions, c.prev.sessions)) : null, key_events_change_pct: c.prev ? r4(pctCh(c.cur.key_events, c.prev.key_events)) : null })),
    };
  }

  /* ---------- rendering helpers ---------- */
  const colorOf = (list) => { const m = {}; list.forEach((c, i) => (m[c.channel] = i < COLORS.length ? COLORS[i] : OTHER)); return m; };
  const delta = (cur, prev) => {
    if (prev == null) return '';
    if (!prev) return cur ? '<small class="ch-up">new</small>' : '';
    const p = (cur - prev) / prev; if (Math.abs(p) < 0.0005) return '<small>0%</small>';
    return `<small class="${p > 0 ? 'ch-up' : 'ch-down'}">${p > 0 ? '▲' : '▼'} ${Math.abs(p * 100).toFixed(1)}%</small>`;
  };
  const MET = { sessions: { label: 'Sessions', fmt: fN }, key_events: { label: 'Key events', fmt: fN }, revenue: { label: 'Revenue', fmt: fMoney }, forms: { label: 'Form fills', fmt: fN } };
  function bars(s, metric, n) {
    const list = s.sum.channels.filter((c) => c.cur[metric] || (c.prev && c.prev[metric])).slice(0, n || 10);
    const col = colorOf(s.sum.channels); const max = Math.max(1, ...list.map((c) => c.cur[metric] || 0)); const M = MET[metric];
    if (!list.length) return '<div class="vz-note">No ' + esc(M.label.toLowerCase()) + ' recorded in this period.</div>';
    return `<div class="ch-bars">${list.map((c) => `<div class="ch-bar"><span class="l"><b style="background:${col[c.channel]}"></b>${esc(c.channel)}</span><span class="v">${esc(M.fmt(c.cur[metric]))}${metric === 'sessions' ? `<small>${fPct(c.share)}</small>` : ''}${c.prev ? delta(c.cur[metric], c.prev[metric]) : ''}</span><span class="t"><i style="width:${((c.cur[metric] || 0) / max) * 100}%;background:${col[c.channel]}"></i></span></div>`).join('')}</div>`;
  }
  function shareBars(s) {
    const col = colorOf(s.sum.channels);
    const seg = (k) => s.sum.channels.filter((c) => c[k] > 0).map((c) => `<i title="${esc(c.channel)} ${fPct(c[k])}" style="width:${c[k] * 100}%;background:${col[c.channel]}"></i>`).join('');
    return `<div class="ch-share">${s.hasCmp ? `<div class="row"><span>Baseline</span><div class="st">${seg('prev_share')}</div></div>` : ''}<div class="row"><span>Period</span><div class="st">${seg('share')}</div></div>
      <div class="ch-leg">${s.sum.channels.slice(0, 10).map((c) => `<span><b style="background:${col[c.channel]}"></b>${esc(c.channel)}</span>`).join('')}</div></div>`;
  }
  function table(s) {
    const H = s.hasCmp;
    const cols = [['Channel', (c) => esc(c.channel)]]
      .concat(H ? [['Sessions (base)', (c) => fN(c.prev.sessions)]] : []).concat([['Sessions', (c) => fN(c.cur.sessions)]]).concat(H ? [['Change', (c) => delta(c.cur.sessions, c.prev.sessions) || '—']] : [])
      .concat(H ? [['Engagement (base)', (c) => fPct(c.prev.engagement_rate)]] : []).concat([['Engagement', (c) => fPct(c.cur.engagement_rate)]])
      .concat(H ? [['Key events (base)', (c) => fN(c.prev.key_events)]] : []).concat([['Key events', (c) => fN(c.cur.key_events)]]).concat(H ? [['Change', (c) => delta(c.cur.key_events, c.prev.key_events) || '—']] : [])
      .concat(H ? [['Key event rate (base)', (c) => fPct(c.prev.conv_rate)]] : []).concat([['Key event rate', (c) => fPct(c.cur.conv_rate)]]);
    return `<div class="ch-scroll"><table class="ch-tbl"><thead><tr>${cols.map((c) => `<th>${c[0]}</th>`).join('')}</tr></thead><tbody>${s.sum.channels.map((c) => `<tr>${cols.map((x) => `<td>${x[1](c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  const NOTE = 'GA4 Data API · all traffic · session default channel group. Baseline = comparison period. Key events are all GA4 key events (not only form fills). Active users are not additive across channels.';

  /* ---------- Overview card ---------- */
  const UI = Object.assign({ m: 'sessions' }, ls.get('seoos_ch', {}));
  function cardHtml(s) {
    const head = `<div class="so-card-h"><div><h3>All traffic by channel</h3><p class="note">GA4 · ${s.R ? (s.R.cmp ? 'baseline ' + esc(lbl(s.R.cmp)) + ' → ' : '') + esc(lbl(s.R.cur)) : ''}</p></div></div>`;
    let body;
    if (!s.linked) body = '<div class="vz-empty">No GA4 property is linked to this property. Open the Google button at the bottom to choose one.</div>';
    else if (s.loading) body = '<div class="vz-empty">Loading GA4 channels…</div>';
    else if (s.error) body = `<div class="vz-empty"><b>GA4 channels could not load.</b><br>${esc(s.error)}</div>`;
    else if (!s.sum.channels.length) body = '<div class="vz-empty">GA4 recorded no sessions in this period.</div>';
    else body = `<div class="so-badges"><span class="so-badge imp">GA4 (live)</span></div>
      ${s.R.cmp && s.R.cmp.start > s.R.cur.end ? '<p class="vz-note" style="color:var(--color-warn)">The comparison period is after the selected period, so changes read backwards in time. Ask the assistant for the periods (e.g. “Q3 2026 vs Q2 2026”) and they are ordered automatically.</p>' : ''}
      <div class="ch-cols"><div class="vz-panel"><div class="vz-head"><div><h4>Share of sessions</h4><small>${s.hasCmp ? 'Baseline vs period' : 'Selected period'}</small></div></div>${shareBars(s)}</div>
      <div class="vz-panel"><div class="vz-head"><div><h4>${esc(MET[UI.m].label)} by channel</h4><small>${s.hasCmp ? 'Change vs baseline' : 'Selected period'}</small></div><div class="vz-tabs" role="group" aria-label="Metric">${['sessions', 'key_events', 'revenue'].map((k) => `<button data-ch="${k}" aria-pressed="${k === UI.m}">${esc(MET[k].label)}</button>`).join('')}</div></div>${bars(s, UI.m)}</div></div>
      ${table(s)}${s.cmpError ? `<p class="vz-note">Comparison period could not load: ${esc(s.cmpError)}</p>` : ''}<p class="vz-note">${esc(NOTE)} <button class="ch-link" data-chev="open">Choose form-fill events</button></p>`;
    return `<div class="so-card span2" id="ov-channels" data-card="ov-channels">${head}${body}</div>`;
  }
  function placeCard() {
    if (!ready() || SEO().S.section !== 'overview') return;
    const anchor = document.getElementById('ov-google'); if (!anchor) return;
    const s = now(); const html = cardHtml(s);
    const sig = html.length + '|' + UI.m + '|' + (s.at || '') + '|' + (s.R ? s.R.cur.start + s.R.cur.end + (s.R.cmp ? s.R.cmp.start : '') : '') + '|' + (s.loading ? 'l' : '') + (s.error || '');
    let el = document.getElementById('ov-channels');
    if (el && el.dataset.sig === sig && el.previousElementSibling === anchor) return;
    const tmp = document.createElement('div'); tmp.innerHTML = html; const n = tmp.firstElementChild; n.dataset.sig = sig;
    if (el) el.remove();
    anchor.after(n);
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-ch]'); if (!b) return;
    UI.m = b.dataset.ch; ls.set('seoos_ch', UI); const el = document.getElementById('ov-channels'); if (el) el.dataset.sig = ''; placeCard();
  });

  /* ---------- form-fill event picker ---------- */
  async function openEvents() {
    const id = ga4Id(); if (!id) { SEO().toast('Link a GA4 property first.'); return; }
    let m = document.getElementById('ch-ev-modal'); if (m) m.remove();
    m = document.createElement('div'); m.id = 'ch-ev-modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
    m.innerHTML = '<div class="box"><div class="hd"><b>Form-fill events</b><p>Loading GA4 events for the selected period…</p></div></div>';
    document.body.appendChild(m);
    const R = ranges(); const ev = await load('ga4ev', id, R.cur);
    if (ev.error) { m.querySelector('.hd p').textContent = 'GA4 events could not load: ' + ev.error; return; }
    const by = {}; ev.rows.forEach((r) => { const o = (by[r.event] = by[r.event] || { event: r.event, count: 0, key: 0 }); o.count += r.count; o.key += r.key_events; });
    const list = Object.values(by).sort((a, b) => b.count - a.count);
    const cfg = formConfig(ev.rows); const sel = new Set(cfg.events);
    m.querySelector('.box').innerHTML = `<div class="hd"><b>Form-fill events</b><p>Tick the GA4 events that count as a form fill for ${esc(SEO().curModel.prop.name)} (for example Contact Us forms, CallRail clicks, financing and product-page forms). Reports that ask for form fills add up these events. Counts are for ${esc(lbl(R.cur))}, all channels.${cfg.confirmed ? '' : ' Pre-ticked events were auto-detected from their names — please check them.'}</p></div>
      <div class="bd">${list.map((x) => `<label><input type="checkbox" value="${esc(x.event)}" ${sel.has(x.event) ? 'checked' : ''}><span>${esc(x.event)}${x.key ? ' <small>· key event</small>' : ''}</span><small>${fN(x.count)}</small></label>`).join('') || '<p>No events recorded in this period.</p>'}</div>
      <div class="ft"><button class="btn" data-chev="close">Cancel</button><button class="btn primary" data-chev="save">Save</button></div>`;
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-chev]'); if (!b) return;
    const a = b.dataset.chev, m = document.getElementById('ch-ev-modal');
    if (a === 'open') { e.preventDefault(); openEvents(); return; }
    if (a === 'close' && m) { m.remove(); return; }
    if (a === 'save' && m) {
      const events = [...m.querySelectorAll('input[type=checkbox]:checked')].map((x) => x.value);
      ls.set(evKey(pid()), { events, at: new Date().toISOString() }); m.remove();
      SEO().toast(events.length ? 'Form fills = ' + events.join(', ') : 'No form-fill events selected');
    }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { const m = document.getElementById('ch-ev-modal'); if (m) m.remove(); } });

  /* ---------- assistant charts ---------- */
  const CH_RE = /\bchannels?\b|traffic sources?|\bsources? of traffic|where (does|is) (our|the|my)? ?traffic|\breferr(al|als|ing)\b|\bdirect traffic\b|\bpaid (search|social)\b|\borganic social\b|\bai assistants?\b|\bemail traffic\b|\ball traffic\b|source ?\/ ?medium|\baffiliates?\b|form[- ]?fills?/i;
  const isReport = (t) => /\b(report|reporting|pdf|export|download)\b/i.test(t);
  function chatHtml(s, metric) {
    if (!s.linked) return '<div class="vz-msg"><b>Traffic by channel</b><div class="vz-note">No GA4 property is linked to this property. Use the Google button at the bottom of the page.</div></div>';
    if (s.error) return `<div class="vz-msg"><b>Traffic by channel</b><div class="vz-note">GA4 could not load: ${esc(s.error)}</div></div>`;
    if (!s.sum.channels.length) return '<div class="vz-msg"><b>Traffic by channel</b><div class="vz-note">GA4 recorded no sessions in this period for these channels.</div></div>';
    const t = s.sum.total, p = s.sum.prevTotal;
    const formNote = metric === 'forms' ? `<span class="vz-note">Form fills = ${esc((s.form && s.form.events && s.form.events.join(', ')) || 'no events selected')}${s.form && !s.form.confirmed ? ' (auto-detected — <button class="ch-link" data-chev="open">confirm</button>)' : ''}</span>` : '';
    return `<div class="vz-msg"><b>${esc(MET[metric].label)} by channel${s.sum.focus ? ' (' + esc(s.sum.focus.join(', ')) + ')' : ' (all traffic)'}</b><span class="vz-note">GA4 · ${s.hasCmp ? 'baseline ' + esc(lbl(s.R.cmp)) + ' → ' : ''}${esc(lbl(s.R.cur))}</span>${formNote}
      <div class="vz-big"><b>${esc(MET[metric].fmt(t[metric]))}</b>${p ? delta(t[metric], p[metric]) + `<span class="vz-note">vs ${esc(MET[metric].fmt(p[metric]))} in the baseline</span>` : ''}</div>${bars(s, metric, 8)}${shareBars(s)}</div>`;
  }
  function addChart(text) {
    if (!CH_RE.test(text) || isReport(text) || /^\s*(undo|reset)/i.test(text) || !ready()) return;
    const forms = wantsForms(text);
    const metric = forms ? 'forms' : /revenue|sales/i.test(text) ? 'revenue' : /key events?|conversions?|leads?/i.test(text) ? 'key_events' : 'sessions';
    const S = SEO().S; const msg = { r: 'a', h: '<span class="vz-note">Loading GA4 traffic by channel…</span>' };
    setTimeout(async () => { // after the assistant applied the request (date range, property…)
      if (!ready()) return;
      (S.chatLog[S.pid] = S.chatLog[S.pid] || []).push(msg); SEO().render();
      const fc = channelsIn(text);
      let s; try { s = await ensure({ events: forms, channels: fc.length ? fc : null }); } catch (e) { s = { linked: true, error: e.message }; }
      msg.h = chatHtml(s, metric); SEO().render(); placeCard();
      setTimeout(() => { const lg = document.getElementById('so-log'); if (lg) lg.scrollTop = lg.scrollHeight; }, 80);
    }, 1200);
  }
  window.addEventListener('keydown', (e) => {
    const ta = e.target; if (!ta || ta.id !== 'so-chat-in' || e.key !== 'Enter' || e.shiftKey) return;
    const text = ta.value.trim(); if (text) addChart(text);
  }, true);
  window.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-act="chat-send"], [data-act="chat-sugg"]'); if (!b) return;
    const text = b.dataset.act === 'chat-sugg' ? b.dataset.q || '' : ((document.getElementById('so-chat-in') || {}).value || '');
    if (text.trim()) addChart(text.trim());
  }, true);

  window.SEOCH = { ensure, now, snap, summarize, parsePeriods, applyPeriods, ensureChronological, channelsIn, wantsForms, openEvents, isChannelQuery: (t) => CH_RE.test(t), lbl, NOTE, COLORS, OTHER, fmt: { fN, fPct, fMoney, fSec } };

  let tm = 0;
  new MutationObserver(() => { clearTimeout(tm); tm = setTimeout(placeCard, 60); }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(() => { const g = document.getElementById('seoos-gate'); if ((!g || g.hidden) && ready()) placeCard(); }, 1500);
})();
