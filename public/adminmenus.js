/* Dashboard OS — admin menus in the sidebar (added 2026-10-27). Loads after tenant.js and aigov.js.
   - Every dashboard: "API tracker" — sign-ins and Semrush / GA4 / Search Console / PageSpeed / Clarity calls with date, time,
     dashboard, IP address and location (GET /api/session?audit=1, see api/_audit.js). Each dashboard sees its own
     entries; the master sees every dashboard and failed sign-ins. Export as CSV or Excel (.xlsx, written in the page).
   - Master dashboard only: "Client logins" and "AI models & usage" as their own menus (the panels from tenant.js and
     aigov.js, mounted inline instead of in a pop-up). */
(function () {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('en-US');
  const login = () => (window.SEOLOGIN && window.SEOLOGIN.get ? window.SEOLOGIN.get() : null);
  const isMaster = () => { const l = login(); return !!(l && l.kind === 'main'); };
  const css = `
#at-root{font:13px/1.5 var(--font-anthropic-sans);color:var(--color-fg)}
#at-root .at-card{background:var(--color-panel);border:1px solid var(--color-border-line);border-radius:14px;padding:16px;margin-bottom:12px}
#at-root .at-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end}
#at-root label{display:flex;flex-direction:column;gap:3px;font-size:11.5px;color:var(--color-fg-muted)}
#at-root input,#at-root select{padding:6px 9px;border:1px solid var(--color-border-line);border-radius:8px;background:var(--color-bg);color:var(--color-fg);font:12.5px var(--font-anthropic-sans)}
#at-root input[type=search]{min-width:200px}
#at-root .at-bar label{min-width:0}#at-root select{max-width:240px}
#at-root button{padding:7px 12px;border-radius:9px;border:1px solid var(--color-border-line);background:var(--color-panel);color:var(--color-fg);font:600 12.5px var(--font-anthropic-sans);cursor:pointer;transition:background .15s ease,border-color .15s ease}
#at-root button:hover{border-color:var(--color-fg-muted)}#at-root button.pri{background:var(--color-fg);color:var(--color-bg);border-color:var(--color-fg)}
#at-root button:disabled{opacity:.55;cursor:default}
#at-root .chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:12px}
#at-root .chips button{padding:4px 11px;border-radius:999px;font-weight:600;font-size:12px}
#at-root .chips button[aria-pressed=true]{background:var(--color-fg);color:var(--color-bg);border-color:var(--color-fg)}
#at-root .kp{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-top:12px}
#at-root .kp div{border:1px solid var(--color-border-line);border-radius:12px;padding:10px 12px;background:var(--color-bg);animation:at-in .35s ease both}
#at-root .kp b{display:block;font:400 22px var(--font-anthropic-serif)}#at-root .kp span{font-size:11.5px;color:var(--color-fg-muted)}
#at-root .tw{overflow-x:auto;margin-top:6px}
#at-root table{width:100%;border-collapse:collapse;font-size:12px}
#at-root th,#at-root td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--color-border-line);vertical-align:top;white-space:nowrap}
#at-root th{font-weight:600;color:var(--color-fg-muted);font-size:11px;text-transform:uppercase;letter-spacing:.03em;position:sticky;top:0;background:var(--color-panel)}
#at-root td.wrap{white-space:normal;word-break:break-all;min-width:140px}
#at-root .pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px;font-weight:600;border:1px solid var(--color-border-line)}
#at-root .s-Sign-in{color:#6b4fbb;border-color:currentColor}#at-root .s-Semrush{color:#e2541a;border-color:currentColor}#at-root .s-GA4{color:#c77a00;border-color:currentColor}#at-root .s-GSC{color:#2a7de1;border-color:currentColor}#at-root .s-PageSpeed{color:#1e8e3e;border-color:currentColor}#at-root .s-Clarity{color:#0b6fb8;border-color:currentColor}
#at-root .bad{color:var(--color-bad)}#at-root .ok{color:var(--color-ok)}#at-root .muted{color:var(--color-fg-muted)}
#at-root .note{font-size:12px;color:var(--color-fg-muted);margin:8px 0 0}
#at-root .empty{padding:28px 10px;text-align:center;color:var(--color-fg-muted)}
#at-root .skel{height:12px;border-radius:6px;background:linear-gradient(90deg,var(--color-border-line),var(--color-bg),var(--color-border-line));background-size:200% 100%;animation:at-sh 1.2s linear infinite;margin:10px 0}
@keyframes at-sh{to{background-position:-200% 0}}@keyframes at-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){#at-root .kp div,#at-root .skel{animation:none}}
@media (max-width:640px){#at-root input[type=search],#at-root select,#at-root input[type=date]{min-width:0;width:100%;max-width:100%;box-sizing:border-box}#at-root .at-bar label{flex:1 1 140px}}`;
  const st = document.createElement('style'); st.id = 'at-css'; st.textContent = css; document.head.appendChild(st);

  /* ---------- sections ---------- */
  const SECS = [
    { key: 'logins', label: 'Client logins', master: true, desc: 'Client logins, the shared Google account and Semrush keys per property.', host: '<div id="tn-panel" class="inline"><div class="tp"><p>Loading…</p></div></div>', mount: () => { const h = document.getElementById('tn-panel'); if (h && !h.dataset.m && window.SEOTN) window.SEOTN.mount(); } },
    { key: 'aimodels', label: 'AI models & usage', master: true, desc: 'OpenRouter key, model routing, budgets, approvals and AI usage for every dashboard.', host: '<div id="ai-panel" class="inline"><div class="tp"><p>Loading…</p></div></div>', mount: () => { const h = document.getElementById('ai-panel'); if (h && !h.dataset.m && window.SEOAI && window.SEOAI.mount) window.SEOAI.mount(); } },
    { key: 'apitrack', label: 'API tracker', master: false, desc: 'Sign-ins and Semrush, GA4, Search Console, PageSpeed and Clarity API calls with date, time, IP address and location.', host: '<div id="at-root"></div>', mount: () => trackerMount() },
  ];
  const mine = () => SECS.filter((s) => !s.master || isMaster());
  function register() {
    const X = window.SEO; if (!X || !X.SECTIONS || !X.act || !login()) return false;
    mine().forEach((s) => {
      if (Object.prototype.hasOwnProperty.call(X.SECTIONS, s.key)) return;
      // non-enumerable, so the report builder's section list is unchanged
      Object.defineProperty(X.SECTIONS, s.key, { enumerable: false, configurable: true, value: { label: s.label, ix: '', desc: s.desc, need: () => [], render: () => s.host } });
    });
    return true;
  }
  function navFix() {
    const nav = document.getElementById('so-nav'); if (!nav || !window.SEO) return;
    let added = false;
    mine().forEach((s) => {
      if (document.getElementById('nav-' + s.key) || !window.SEO.SECTIONS[s.key]) return;
      const b = document.createElement('button'); b.dataset.act = 'nav'; b.dataset.s = s.key; b.id = 'nav-' + s.key;
      b.innerHTML = '<span class="ix">00</span><span class="lb">' + esc(s.label) + '</span>';
      const settings = document.getElementById('nav-settings');
      if (settings && settings.parentNode === nav) nav.insertBefore(b, settings); else nav.appendChild(b);
      added = true;
    });
    if (added) { let n = 1; nav.querySelectorAll('button[data-s]').forEach((x) => { const ix = x.querySelector('.ix'); if (ix) ix.textContent = String(n).padStart(2, '0'); n++; }); }
    const cur = window.SEO.S && window.SEO.S.section;
    mine().forEach((s) => { const b = document.getElementById('nav-' + s.key); if (b) b.setAttribute('aria-current', s.key === cur ? 'page' : 'false'); });
  }
  function tick() {
    if (!register()) return;
    navFix();
    const cur = window.SEO.S && window.SEO.S.section;
    const s = mine().find((x) => x.key === cur); if (s) s.mount();
  }
  let tm = 0;
  // when the dashboard redraws the menu or the sidebar, put these menus back in the same frame (no flash)
  const inShell = (m) => { const n = m.target; return !!(n && n.closest && (n.closest('#so-work') || n.closest('#so-nav')) && !n.closest('#at-root,#tn-panel,#ai-panel')); };
  new MutationObserver((ms) => { if (ms.some(inShell)) { try { tick(); } catch (e) { /* next tick */ } } clearTimeout(tm); tm = setTimeout(tick, 60); }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(tick, 900);
  // open #apitrack / #logins / #aimodels directly
  const boot = setInterval(() => {
    if (!register()) return; clearInterval(boot); navFix();
    const h = location.hash.replace('#', '');
    if (mine().some((s) => s.key === h) && window.SEO.S.section !== h) { try { window.SEO.act.show_section(h, { noUndo: true }); window.SEO.render(); } catch (e) { /* ignore */ } }
  }, 250);

  /* ---------- API tracker ---------- */
  const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const T = { from: ymd(new Date(Date.now() - 6 * 864e5)), to: ymd(new Date()), src: '', dash: '', q: '', data: null, err: null, loading: false, shown: 100, key: '' };
  const SRC = ['Sign-in', 'Semrush', 'GA4', 'GSC', 'PageSpeed', 'Clarity'];
  const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return 'local time'; } })();
  const dateOf = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : ymd(d); };
  const timeOf = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0'); };
  const loc = (e) => [e.city, e.region, e.country].filter(Boolean).join(', ');
  const dashName = (k) => { const d = T.data && (T.data.dashboards || []).find((x) => x.key === k); return d ? d.name : k === 'failed' ? 'Unknown (wrong password)' : k; };
  async function load() {
    T.loading = true; T.err = null; render();
    const qs = new URLSearchParams({ audit: '1', from: T.from, to: T.to }); if (T.src) qs.set('src', T.src); if (T.dash) qs.set('dash', T.dash);
    try {
      const r = await fetch('/api/session?' + qs.toString(), { credentials: 'same-origin' });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || !Array.isArray(j.rows)) throw new Error((j && j.error) || 'The tracker could not be loaded (' + r.status + ').');
      T.data = j; T.shown = 100; T.key = qs.toString();
    } catch (e) { T.err = e.message; }
    T.loading = false; render();
  }
  function filtered() {
    const rows = (T.data && T.data.rows) || []; const q = T.q.trim().toLowerCase();
    return q ? rows.filter((e) => [e.ip, e.city, e.region, e.country, e.prop, e.op, e.src, e.dev, e.who, e.t].join(' ').toLowerCase().includes(q)) : rows;
  }
  function trackerMount() {
    const root = document.getElementById('at-root'); if (!root) return;
    if (root.dataset.m === '1') return;
    root.dataset.m = '1';
    if (!T.data && !T.loading) load(); else render();
  }
  function render() {
    const root = document.getElementById('at-root'); if (!root) return;
    const admin = isMaster();
    const rows = filtered();
    const d = T.data;
    const count = (src) => rows.filter((e) => e.src === src).length;
    const failed = rows.filter((e) => e.src === 'Sign-in' && e.op === 'failed').length;
    const ips = new Set(rows.map((e) => e.ip).filter(Boolean)).size;
    const countries = new Set(rows.map((e) => e.country).filter(Boolean)).size;
    const kp = d ? `<div class="kp">
      <div><b>${nf.format(rows.length)}</b><span>Entries${T.q ? ' matching' : ''}</span></div>
      <div><b>${nf.format(count('Sign-in'))}</b><span>Sign-ins${admin && failed ? ' · <span class="bad">' + nf.format(failed) + ' failed</span>' : ''}</span></div>
      <div><b>${nf.format(count('Semrush'))}</b><span>Semrush calls</span></div>
      <div><b>${nf.format(count('GA4'))}</b><span>GA4 calls</span></div>
      <div><b>${nf.format(count('GSC'))}</b><span>Search Console calls</span></div>
      <div><b>${nf.format(count('Clarity'))}</b><span>Clarity calls (10 per site per day)</span></div>
      <div><b>${nf.format(ips)}</b><span>IP addresses · ${nf.format(countries)} countr${countries === 1 ? 'y' : 'ies'}</span></div></div>` : '';
    const dashSel = admin ? `<label>Dashboard<select data-at="dash"><option value="">All dashboards</option>${((d && d.dashboards) || []).map((x) => `<option value="${esc(x.key)}" ${T.dash === x.key ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}${T.dash && !((d && d.dashboards) || []).some((x) => x.key === T.dash) ? `<option value="${esc(T.dash)}" selected>${esc(T.dash)}</option>` : ''}</select></label>` : '';
    const head = ['Date', 'Time', admin ? 'Dashboard' : null, 'Source', 'Action', 'Property', 'Status', 'ms', 'IP address', 'Location', 'Device'].filter(Boolean);
    const okStatus = (s) => s === 200 || (typeof s === 'number' && s < 300);
    const body = rows.slice(0, T.shown).map((e) => `<tr><td>${esc(dateOf(e.at))}</td><td>${esc(timeOf(e.at))}</td>${admin ? `<td>${esc(e.who || dashName(e.t))}</td>` : ''}<td><span class="pill s-${esc(e.src)}">${esc(e.src)}</span></td><td>${esc(e.op)}</td><td class="wrap">${esc(e.prop || '—')}</td><td class="${okStatus(e.status) ? 'ok' : 'bad'}">${esc(e.status)}</td><td>${e.ms != null ? esc(nf.format(e.ms)) : ''}</td><td>${esc(e.ip || '—')}</td><td>${esc(loc(e) || '—')}</td><td>${esc(e.dev || '')}</td></tr>`).join('');
    const table = T.loading && !d ? '<div class="skel"></div><div class="skel" style="width:80%"></div><div class="skel" style="width:60%"></div>'
      : T.err ? `<div class="empty bad">${esc(T.err)} <button data-at="reload">Try again</button></div>`
      : !rows.length ? `<div class="empty">No API activity ${T.q ? 'matches this search' : 'in this period'}. Entries can take up to 5 minutes to appear.</div>`
      : `<div class="tw"><table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>
        ${rows.length > T.shown ? `<p class="note">Showing ${nf.format(T.shown)} of ${nf.format(rows.length)}. <button data-at="more">Show 200 more</button></p>` : ''}`;
    const prevSearch = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.at === 'q' ? document.activeElement.selectionStart : null;
    root.innerHTML = `<div class="at-card">
      <div class="at-bar">
        <label>From<input type="date" data-at="from" value="${esc(T.from)}" max="${esc(ymd(new Date()))}"></label>
        <label>To<input type="date" data-at="to" value="${esc(T.to)}" max="${esc(ymd(new Date()))}"></label>
        ${dashSel}
        <label>Search<input type="search" data-at="q" value="${esc(T.q)}" placeholder="IP, city, property, action…"></label>
        <button class="pri" data-at="reload" ${T.loading ? 'disabled' : ''}>${T.loading ? 'Loading…' : 'Refresh'}</button>
        <button data-at="csv" ${rows.length ? '' : 'disabled'}>Export CSV</button>
        <button data-at="xlsx" ${rows.length ? '' : 'disabled'}>Export Excel</button>
      </div>
      <div class="chips" role="group" aria-label="Source"><button data-at-src="" aria-pressed="${!T.src}">All</button>${SRC.map((s) => `<button data-at-src="${esc(s)}" aria-pressed="${T.src === s}">${esc(s === 'GSC' ? 'Search Console' : s)}</button>`).join('')}</div>
      ${kp}</div>
      <div class="at-card">${table}
      <p class="note">${admin ? 'Every dashboard and failed sign-ins are shown here (master dashboard). ' : 'Only this dashboard\'s activity is shown. '}Times are in your time zone (${esc(tz)}). Location is approximate, from the IP address. Each Semrush, GA4, Search Console, PageSpeed and Clarity call the server makes is recorded (answers served from the server cache are not new calls); entries can take up to 5 minutes to appear. Kept ${esc(d ? d.retentionDays : 90)} days.${d && d.truncated ? ' <span class="bad">More than ' + nf.format(d.rows.length) + ' entries in this period: narrow the dates to see them all.</span>' : ''}</p></div>`;
    if (prevSearch != null) { const i = root.querySelector('[data-at="q"]'); if (i) { i.focus(); try { i.setSelectionRange(prevSearch, prevSearch); } catch (e) { /* ignore */ } } }
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('#at-root [data-at],#at-root [data-at-src]'); if (!b || b.tagName === 'INPUT' || b.tagName === 'SELECT') return;
    if (b.dataset.atSrc != null) { T.src = b.dataset.atSrc; load(); return; }
    const a = b.dataset.at;
    if (a === 'reload') return load();
    if (a === 'more') { T.shown += 200; return render(); }
    if (a === 'csv') return exportCsv();
    if (a === 'xlsx') return exportXlsx();
  });
  document.addEventListener('change', (e) => {
    const i = e.target.closest && e.target.closest('#at-root [data-at]'); if (!i) return;
    const a = i.dataset.at;
    if (a === 'from' || a === 'to') { if (/^\d{4}-\d{2}-\d{2}$/.test(i.value)) { T[a] = i.value; if (T.from > T.to) { if (a === 'from') T.to = T.from; else T.from = T.to; } load(); } }
    if (a === 'dash') { T.dash = i.value; load(); }
  });
  document.addEventListener('input', (e) => { const i = e.target.closest && e.target.closest('#at-root [data-at="q"]'); if (!i) return; T.q = i.value; T.shown = 100; render(); });

  /* ---------- export ---------- */
  function exportRows() {
    const admin = isMaster();
    const cols = ['Date', 'Time', 'UTC timestamp', admin ? 'Dashboard' : null, 'Source', 'Action', 'Property', 'Status', 'Duration (ms)', 'IP address', 'City', 'Region', 'Country', 'Device'].filter(Boolean);
    const data = filtered().map((e) => [dateOf(e.at), timeOf(e.at), e.at, admin ? (e.who || dashName(e.t)) : null, e.src, e.op, e.prop || '', e.status, e.ms == null ? '' : e.ms, e.ip || '', e.city || '', e.region || '', e.country || '', e.dev || ''].filter((v, i) => admin || i !== 3));
    return { cols, data };
  }
  const fileBase = () => 'api-tracker_' + T.from + '_to_' + T.to + (T.src ? '_' + T.src.toLowerCase() : '');
  function save(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800); }
  function exportCsv() {
    const { cols, data } = exportRows();
    // a leading = + - @ would make a spreadsheet treat the cell as a formula: prefix it with an apostrophe
    const q = (v) => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s) && typeof v !== 'number') s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    save(new Blob(['﻿' + [cols].concat(data).map((r) => r.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), fileBase() + '.csv');
  }
  // minimal .xlsx writer (Office Open XML in a stored zip): no external library, works offline and with the page's CSP
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (u8) => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zip(files) {
    const enc = new TextEncoder(); const parts = []; const central = []; let off = 0;
    files.forEach(([name, text]) => {
      const nm = enc.encode(name), data = enc.encode(text), crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true); h.setUint16(10, 0, true); h.setUint16(12, 0x21, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), nm, data);
      const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true); c.setUint16(12, 0, true); c.setUint16(14, 0x21, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nm.length, true); c.setUint16(30, 0, true); c.setUint16(32, 0, true); c.setUint16(34, 0, true); c.setUint16(36, 0, true); c.setUint32(38, 0, true); c.setUint32(42, off, true);
      central.push(new Uint8Array(c.buffer), nm);
      off += 30 + nm.length + data.length;
    });
    const csize = central.reduce((a, b) => a + b.length, 0);
    const e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
    return new Blob(parts.concat(central, [new Uint8Array(e.buffer)]), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  const xesc = (s) => String(s).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const colName = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  function exportXlsx() {
    const { cols, data } = exportRows();
    const cell = (v, r, c, style) => { const ref = colName(c) + r; if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}"${style ? ' s="1"' : ''}><v>${v}</v></c>`; return `<c r="${ref}" t="inlineStr"${style ? ' s="1"' : ''}><is><t xml:space="preserve">${xesc(v == null ? '' : v)}</t></is></c>`; };
    const rowsXml = [cols].concat(data).map((row, ri) => `<row r="${ri + 1}">${row.map((v, ci) => cell(v, ri + 1, ci, ri === 0)).join('')}</row>`).join('');
    const widths = cols.map((h, i) => Math.min(48, Math.max(h.length, ...data.slice(0, 500).map((r) => String(r[i] == null ? '' : r[i]).length)) + 2));
    const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rowsXml}</sheetData><autoFilter ref="A1:${colName(cols.length - 1)}${data.length + 1}"/></worksheet>`;
    const files = [
      ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
      ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="API tracker" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">\'API tracker\'!$A$1:$' + colName(cols.length - 1) + '$' + (data.length + 1) + '</definedName></definedNames></workbook>'],
      ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
      ['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
      ['xl/worksheets/sheet1.xml', sheet],
    ];
    save(zip(files), fileBase() + '.xlsx');
  }
  window.SEOTRACK = { reload: load, filter: (src) => { T.src = SRC.includes(src) ? src : ''; load(); }, _xlsx: exportXlsx, _rows: exportRows };
})();
