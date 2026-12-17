/* SEO OS — Assistant agent panel design (added 2026-10-26). Loads after agentbot.js; only changes the look of the
   assistant panel: a compact header with status and "New chat", a context strip (property, period, comparison),
   a welcome screen with grouped starter tasks for the agent, follow-up chips, chat bubbles, step lists and a composer.
   Prompts are sent through the same assistant (rule-based for quick view changes, the Claude agent for everything else).
   Chat history (added 2026-10-27): the conversation of every property is saved in this browser for the signed-in login
   and comes back after a page reload (anything still running is marked "interrupted"). "New chat" files the current
   conversation under History; History reopens saved conversations and the saved reports (report.js keeps them). */
(function () {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const css = `
#so-chat{background:var(--so-panel)}
#so-chat .so-chat-h{padding:12px 14px 10px;align-items:center;gap:10px}
#so-chat .so-chat-h > div:not(.agu-h){display:none}
.agu-h{display:flex;align-items:center;gap:10px;flex:1;min-width:0}
.agu-ic{width:32px;height:32px;border-radius:10px;flex:none;display:grid;place-items:center;background:color-mix(in srgb,var(--so-s1,#2482AB) 16%,transparent);color:var(--so-s1,#2482AB)}
.agu-t{min-width:0}.agu-t b{display:block;font-size:14px;line-height:1.2}
.agu-st{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--so-muted);margin-top:2px}
.agu-dot{width:7px;height:7px;border-radius:50%;background:var(--so-ok,#1f7a4d)}.agu-dot.off{background:var(--so-muted)}
.agu-new{all:unset;cursor:pointer;font-size:11.5px;font-weight:600;border:1px solid var(--so-line);border-radius:8px;padding:4px 9px;color:var(--so-fg);white-space:nowrap;flex:none}
.agu-new:hover{background:var(--so-soft)}
.agu-ctx{display:flex;gap:6px;flex-wrap:wrap;padding:8px 14px;border-bottom:1px solid var(--so-line);min-width:300px}
.agu-ctx span{font-size:11px;border-radius:999px;padding:2px 8px;background:var(--so-soft);color:var(--so-muted);white-space:nowrap}
.agu-ctx span b{color:var(--so-fg);font-weight:600}
#so-log{gap:10px}
.agu-w{display:flex;flex-direction:column;gap:12px;padding:2px 0}
.agu-w h4{margin:0;font-size:15px;line-height:1.35}.agu-w p{margin:0;font-size:12px;color:var(--so-muted);line-height:1.5}
.agu-caps{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.agu-cap{border:1px solid var(--so-line);border-radius:10px;padding:8px;font-size:11px;color:var(--so-muted);line-height:1.35}
.agu-cap b{display:block;color:var(--so-fg);font-size:12px;margin-bottom:2px}
.agu-g{display:flex;flex-direction:column;gap:6px}
.agu-g .lab{font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;color:var(--so-muted);font-weight:600}
.agu-p{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:8px;width:100%;border:1px solid var(--so-line);border-radius:10px;padding:8px 10px;font-size:12px;line-height:1.35;color:var(--so-fg);background:var(--so-bg,transparent);transition:border-color .15s,background .15s}
.agu-p:hover,.agu-p:focus-visible{border-color:var(--so-s1,#2482AB);background:color-mix(in srgb,var(--so-s1,#2482AB) 8%,transparent)}
.agu-p .e{flex:none;width:18px;text-align:center;color:var(--so-s1,#2482AB)}
.agu-p .a{margin-left:auto;color:var(--so-muted);flex:none}
#so-chat .so-msg{font-size:12.5px;line-height:1.55;padding:10px 12px;border-radius:14px}
#so-chat .so-msg.u{background:var(--so-s1,#2482AB);color:#fff;border-bottom-right-radius:4px}
#so-chat .so-msg.a{background:var(--so-soft);border:1px solid var(--so-line);border-bottom-left-radius:4px}
#so-chat .so-msg.a .ai-ans p{margin:0 0 6px}#so-chat .so-msg.a .ai-ans ul{margin:2px 0 6px;padding-left:18px}#so-chat .so-msg.a .ai-ans li{margin:2px 0}
#so-chat .agb-badge{margin-bottom:6px}
#so-chat .agb-steps{border-left:2px solid var(--so-line);padding-left:8px;margin:6px 0 8px}
#so-chat .agb-step.wait{background:var(--so-panel);border-color:var(--so-s1,#2482AB)}
#so-chat .ai-meta{font-size:10.5px;color:var(--so-muted);margin-top:6px;border-top:1px dashed var(--so-line);padding-top:5px}
#so-chat .so-sugg{padding:6px 14px 8px;gap:6px}
#so-chat .so-sugg button{font-size:11.5px;padding:5px 10px;color:var(--so-fg);background:var(--so-bg,transparent)}
#so-chat .so-sugg button:hover{border-color:var(--so-s1,#2482AB)}
#so-chat .so-sugg.agu-hide{display:none}
#so-chat .so-chat-in{padding:10px 12px 12px}
.agu-comp{position:relative;border:1px solid var(--so-line);border-radius:14px;background:var(--so-bg,transparent);transition:border-color .15s}
.agu-comp:focus-within{border-color:var(--so-s1,#2482AB);box-shadow:0 0 0 3px color-mix(in srgb,var(--so-s1,#2482AB) 18%,transparent)}
#so-chat .agu-comp textarea{border:0;outline:0;background:transparent;height:58px;padding:10px 48px 10px 12px;box-sizing:border-box;font:inherit;font-size:12.5px;line-height:1.45;color:inherit;resize:none;width:100%;box-shadow:none}
.agu-send{all:unset;cursor:pointer;position:absolute;right:8px;bottom:8px;width:32px;height:32px;border-radius:10px;display:grid;place-items:center;background:var(--so-s1,#2482AB);color:#fff}
.agu-send:hover{filter:brightness(1.08)}.agu-send:focus-visible{outline:2px solid var(--so-fg);outline-offset:2px}
#so-chat .so-chat-in .row{font-size:10.5px}#so-chat .so-chat-in .row .btn{display:none}
.agu-hint{font-size:10.5px;color:var(--so-muted)}
#so-chat{position:relative}
.agu-int{margin-top:6px;font-size:11px;color:var(--color-warn,#a3620a)}
#agu-hist{position:absolute;left:10px;right:10px;top:56px;z-index:40;max-height:min(70vh,560px);overflow:auto;background:var(--so-panel);border:1px solid var(--so-line);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.18);padding:12px;font-size:12.5px;animation:agu-in .15s ease both}
@keyframes agu-in{from{opacity:0;transform:translateY(-4px)}}
#agu-hist h4{margin:0 0 6px;font-size:13px}#agu-hist h5{margin:12px 0 6px;font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;color:var(--so-muted)}
#agu-hist .it{display:flex;gap:8px;align-items:flex-start;border:1px solid var(--so-line);border-radius:10px;padding:8px;margin:6px 0}
#agu-hist .it .tx{flex:1;min-width:0}#agu-hist .it b{display:block;font-size:12.5px;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#agu-hist .it small{color:var(--so-muted);font-size:11px}
#agu-hist button{all:unset;cursor:pointer;font-size:11.5px;font-weight:600;border:1px solid var(--so-line);border-radius:8px;padding:3px 8px;white-space:nowrap}#agu-hist button:hover{border-color:var(--so-s1,#2482AB)}
#agu-hist .em{color:var(--so-muted);font-size:12px;margin:4px 0}#agu-hist .top{display:flex;justify-content:space-between;align-items:center;gap:8px}
@media (prefers-reduced-motion:reduce){.agu-p,.agu-comp{transition:none}#agu-hist{animation:none}}`;
  const st = document.createElement('style'); st.id = 'agu-css'; st.textContent = css; document.head.appendChild(st);

  const ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3l1.9 4.6L18.5 9.5 13.9 11.4 12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z" fill="currentColor"/><path d="M18.5 15l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1z" fill="currentColor" opacity=".7"/></svg>';
  const SEND = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 12l16-8-6 16-2.5-6.5L4 12z" fill="currentColor"/></svg>';
  const GROUPS = [
    ['Analyse', [['', 'Why did organic clicks change vs the previous period?'], ['', 'Which pages lost the most Search Console clicks?'], ['', 'Show queries with high impressions and low CTR']]],
    ['Competitors & AI search', [['', 'Compare my homepage with my saved competitors and summarise the gaps'], ['', 'How visible am I in AI answers, and what should I fix first?']]],
    ['Technical', [['', 'Inspect my top 5 pages in Google URL Inspection'], ['', 'Run PageSpeed on my homepage (mobile)']]],
    ['Act', [['', 'Find 5 quick-win tasks and propose them for approval'], ['', 'Build the HTML report for this period']]],
  ];
  const FOLLOW = ['Turn this into tasks for approval', 'Show the evidence behind this', 'Compare with the previous year', 'Build the report'];

  const ready = () => !!(window.SEO && window.SEO.S && window.SEO.curModel && window.dash && document.getElementById('so-chat'));
  let status = null;
  function header() {
    const h = document.querySelector('#so-chat .so-chat-h'); if (!h) return;
    let box = h.querySelector('.agu-h');
    const on = status && status.configured;
    const sig = (on ? 'on' : 'off') + ':h2';
    if (!box) { box = document.createElement('div'); box.className = 'agu-h'; h.insertBefore(box, h.firstChild); }
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.innerHTML = `<div class="agu-ic">${ICON}</div><div class="agu-t"><b>Assistant agent</b><div class="agu-st"><span class="agu-dot ${on ? '' : 'off'}"></span>${on ? 'Claude connected' : 'Quick view commands only (Claude not connected)'}</div></div>
      <button class="agu-new" type="button" data-agu="hist" title="Previous conversations and reports" aria-expanded="false">History</button><button class="agu-new" type="button" data-agu="new" title="Start a new conversation (the current one is kept in History)">New chat</button>`;
  }
  function ctxStrip() {
    const X = window.SEO, m = X.curModel, P = window.dash.params();
    const lab = (r) => { try { return X.rangeLabel(r); } catch (e) { return r.start + ' – ' + r.end; } };
    const html = `${m.prop ? `<span><b>${esc(m.prop.name || m.prop.domain)}</b></span>` : ''}<span>${esc(lab({ start: P.start, end: P.end }))}</span>${P.cmp_start ? `<span>vs ${esc(lab({ start: P.cmp_start, end: P.cmp_end }))}</span>` : ''}${X.GOALS && X.GOALS[X.S.goal] ? `<span>Goal: ${esc(X.GOALS[X.S.goal].label)}</span>` : ''}`;
    let el = document.getElementById('agu-ctx');
    const h = document.querySelector('#so-chat .so-chat-h'); if (!h) return;
    if (!el) { el = document.createElement('div'); el.id = 'agu-ctx'; el.className = 'agu-ctx'; }
    if (el.previousElementSibling !== h) h.after(el);
    if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; }
  }
  function welcome() {
    const log = document.getElementById('so-log'); if (!log) return;
    const L = (window.SEO.S.chatLog || {})[window.SEO.S.pid] || [];
    const sugg = document.getElementById('so-sugg');
    if (L.length) { if (sugg) sugg.classList.remove('agu-hide'); return; }
    if (sugg) sugg.classList.add('agu-hide');
    if (log.querySelector('.agu-w')) return;
    const m = window.SEO.curModel; const name = m.prop ? (m.prop.name || m.prop.domain) : 'this property';
    log.innerHTML = `<div class="agu-w"><div><h4>Hi, I'm your SEO assistant for ${esc(name)}</h4><p>Ask a question or give me a task. I pull live data, show each step and ask before anything that adds tasks or spends Semrush units.</p></div>
      <div class="agu-caps"><div class="agu-cap"><b>Analyse</b>Search Console, GA4, AI answers</div><div class="agu-cap"><b>Act</b>Change the view, run checks, propose tasks</div><div class="agu-cap"><b>Report</b>Summaries and the HTML report</div></div>
      ${GROUPS.map(([g, items]) => `<div class="agu-g"><div class="lab">${esc(g)}</div>${items.map(([, q]) => `<button class="agu-p" data-act="chat-sugg" data-q="${esc(q)}"><span>${esc(q)}</span><span class="a" aria-hidden="true">→</span></button>`).join('')}</div>`).join('')}</div>`;
  }
  // Follow-up chips. The report add-on (report.js) appends its own report examples ([data-rpq]) to the same row; they are
  // left alone here. Before 2026-10-27 this function replaced the whole row whenever those extra buttons were present,
  // report.js added them back, and the two kept undoing each other: the chat flickered non-stop after the first prompt.
  function follow() {
    const sugg = document.getElementById('so-sugg'); if (!sugg || sugg.classList.contains('agu-hide')) return;
    const L = (window.SEO.S.chatLog || {})[window.SEO.S.pid] || [];
    if (!L.length || !(status && status.configured)) return;
    const own = [...sugg.querySelectorAll('button:not([data-rpq])')];
    if (own.length === FOLLOW.length && own.every((b, i) => b.dataset.q === FOLLOW[i])) return;
    own.forEach((b) => b.remove());
    sugg.insertAdjacentHTML('afterbegin', FOLLOW.map((q) => `<button data-act="chat-sugg" data-q="${esc(q)}">${esc(q)}</button>`).join(''));
  }
  function composer() {
    const ta = document.getElementById('so-chat-in'); if (!ta) return;
    if (!ta.parentNode.classList.contains('agu-comp')) {
      const wrap = document.createElement('div'); wrap.className = 'agu-comp';
      ta.parentNode.insertBefore(wrap, ta); wrap.appendChild(ta);
      const b = document.createElement('button'); b.type = 'button'; b.className = 'agu-send'; b.dataset.act = 'chat-send'; b.setAttribute('aria-label', 'Send'); b.innerHTML = SEND; wrap.appendChild(b);
    }
    const ctx = document.getElementById('so-chat-ctx');
    if (ctx && ctx.dataset.agu !== '1') { ctx.dataset.agu = '1'; ctx.classList.add('agu-hint'); }
    if (ctx && ctx.textContent !== 'Enter to send · Shift + Enter for a new line') ctx.textContent = 'Enter to send · Shift + Enter for a new line';
  }
  function apply() {
    if (!ready()) return;
    try { restore(); } catch (e) { /* history is a convenience */ }
    try { header(); ctxStrip(); welcome(); follow(); composer(); } catch (e) { /* the panel keeps its default look */ }
    try { saveSoon(); } catch (e) { /* history is a convenience */ }
  }

  /* ---------- chat history (this browser, per login) ---------- */
  const H = { lid: null, sig: '', t: 0 };
  const store = { get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } } };
  const lid = () => { const l = window.SEOLOGIN && window.SEOLOGIN.get && window.SEOLOGIN.get(); return l ? (l.kind === 'client' ? 'client:' + l.domains[0] : l.kind) : null; };
  const KC = (id) => 'seoos_chat_v1:' + id, KA = (id) => 'seoos_chatarc_v1:' + id;
  const MAXM = 80, MAXH = 40000, MAXA = 30;
  const strip = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
  function propName(pid) {
    try { const X = window.SEO; const p = (X.properties(X.S.custom, X.S.overrides) || []).find((x) => x.pid === pid); return p ? p.name || p.domain : String(pid); } catch (e) { return String(pid); }
  }
  // messages saved without anything that was still running (spinners, live timers, approval waits)
  function clean(m) {
    let h = String(m.h || '');
    const running = /agb-run|ai-dots|agb-step wait/.test(h) || (/rp-msg/.test(h) && /class="bar"/.test(h) && !/data-rp="view"/.test(h));
    if (running && !/agu-int/.test(h)) h = h.replace(/<div class="agb-run">[\s\S]*?<\/div>/g, '').replace(/<span class="ai-dots"[^>]*>(<span><\/span>)*<\/span>/g, '') + '<div class="agu-int">Interrupted: the page was reloaded before this finished. Ask again to run it.</div>';
    if (h.length > MAXH) h = h.slice(0, MAXH) + '…';
    return { r: m.r === 'u' ? 'u' : 'a', h };
  }
  function restore() {
    const X = window.SEO; const id = lid(); if (!X || !X.S || !id || H.lid === id) return;
    const switched = H.lid !== null; H.lid = id; H.sig = '';
    if (switched) X.S.chatLog = {}; // another login signed in on this page: never show its conversations
    const saved = store.get(KC(id), {}); let any = false;
    Object.keys(saved || {}).forEach((pid) => { const e = saved[pid]; const cur = X.S.chatLog[pid]; if ((!cur || !cur.length) && e && Array.isArray(e.msgs) && e.msgs.length) { X.S.chatLog[pid] = e.msgs.map((m) => ({ r: m.r, h: m.h })); any = true; } });
    if (any || switched) setTimeout(() => { try { X.render(); } catch (e) { /* ignore */ } }, 0);
  }
  function snapshotLogs() {
    const X = window.SEO; const all = (X && X.S && X.S.chatLog) || {}; const out = {};
    Object.keys(all).forEach((pid) => { const L = all[pid] || []; if (L.length) out[pid] = { name: propName(pid), at: new Date().toISOString(), msgs: L.slice(-MAXM).map(clean) }; });
    return out;
  }
  function save(force) {
    const id = lid(); if (!id || H.lid !== id) return;
    const X = window.SEO; const all = (X && X.S && X.S.chatLog) || {};
    const sig = Object.keys(all).map((k) => k + ':' + (all[k] || []).length + ':' + (all[k] || []).reduce((a, m) => a + String(m.h || '').length, 0)).join('|');
    if (!force && sig === H.sig) return;
    H.sig = sig;
    const data = snapshotLogs();
    if (!store.set(KC(id), data)) { const a = store.get(KA(id), []); store.set(KA(id), a.slice(0, Math.floor(a.length / 2))); store.set(KC(id), data); }
  }
  function saveSoon() { clearTimeout(H.t); H.t = setTimeout(save, 400); }
  window.addEventListener('pagehide', () => { try { save(true); } catch (e) { /* ignore */ } });
  function archive(pid) {
    const id = lid(); const X = window.SEO; if (!id || !X) return;
    const L = (X.S.chatLog || {})[pid] || []; if (!L.length) return;
    const first = L.find((m) => m.r === 'u');
    const a = store.get(KA(id), []);
    a.unshift({ id: 'c' + Date.now(), pid, name: propName(pid), at: new Date().toISOString(), title: first ? strip(first.h).slice(0, 120) : 'Conversation', n: L.length, msgs: L.slice(-MAXM).map(clean) });
    let keep = a.slice(0, MAXA);
    while (!store.set(KA(id), keep) && keep.length > 1) keep = keep.slice(0, Math.ceil(keep.length / 2));
  }
  const when = (iso) => { try { return new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (e) { return iso; } };
  async function openHist() {
    closeHist();
    const box = document.createElement('div'); box.id = 'agu-hist'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Chat history');
    const id = lid(); const arc = id ? store.get(KA(id), []) : [];
    let reps = []; try { reps = window.SEOREPORTS ? await window.SEOREPORTS.list() : []; } catch (e) { reps = []; }
    box.innerHTML = `<div class="top"><h4>History</h4><button data-agu="hclose">Close</button></div>
      <h5>Conversations</h5>${arc.length ? arc.map((c) => `<div class="it"><div class="tx"><b title="${esc(c.title)}">${esc(c.title)}</b><small>${esc(c.name)} · ${esc(when(c.at))} · ${c.n} message${c.n === 1 ? '' : 's'}</small></div><button data-agu="hopen" data-id="${esc(c.id)}">Open</button><button data-agu="hdel" data-id="${esc(c.id)}" aria-label="Delete conversation">✕</button></div>`).join('') : '<p class="em">No saved conversations yet. "New chat" keeps the current conversation here.</p>'}
      <h5>Reports</h5>${reps.length ? reps.map((r) => `<div class="it"><div class="tx"><b title="${esc(r.text)}">${esc(r.text || 'Report')}</b><small>${esc(r.prop || r.domain || '')}${r.period ? ' · ' + esc(r.period.start) + ' → ' + esc(r.period.end) : ''} · ${esc(when(r.at))}</small></div><button data-agu="ropen" data-id="${esc(r.id)}">View</button><button data-agu="rdl" data-id="${esc(r.id)}">Download</button></div>`).join('') : '<p class="em">No saved reports yet.</p>'}
      <p class="em">Saved in this browser for this login only (last ${MAXA} conversations, last 15 reports).</p>`;
    const chat = document.getElementById('so-chat'); if (!chat) return;
    chat.appendChild(box);
    const hb = chat.querySelector('[data-agu="hist"]'); if (hb) hb.setAttribute('aria-expanded', 'true');
  }
  function closeHist() { const b = document.getElementById('agu-hist'); if (b) b.remove(); const hb = document.querySelector('#so-chat [data-agu="hist"]'); if (hb) hb.setAttribute('aria-expanded', 'false'); }
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-agu="hist"],[data-agu="hclose"],[data-agu="hopen"],[data-agu="hdel"],[data-agu="ropen"],[data-agu="rdl"]');
    if (!b) { const hb = document.getElementById('agu-hist'); if (hb && !hb.contains(e.target)) closeHist(); return; }
    e.preventDefault(); e.stopPropagation();
    const a = b.dataset.agu, X = window.SEO, id = lid();
    if (a === 'hist') { if (document.getElementById('agu-hist')) closeHist(); else openHist(); return; }
    if (a === 'hclose') return closeHist();
    if (a === 'ropen' || a === 'rdl') { if (window.SEOREPORTS) window.SEOREPORTS.open(b.dataset.id, a === 'rdl' ? 'dl' : 'view'); return; }
    if (!id || !X || !X.S) return;
    const arc = store.get(KA(id), []); const c = arc.find((x) => x.id === b.dataset.id); if (!c) return;
    if (a === 'hdel') { store.set(KA(id), arc.filter((x) => x.id !== c.id)); openHist(); return; }
    if (a === 'hopen') {
      if (c.pid !== X.S.pid) { try { X.act.select_property(c.pid, { noUndo: true }); } catch (err) { /* stay on this property */ } }
      const pid = X.S.pid;
      const cur = X.S.chatLog[pid] || [];
      if (cur.length && JSON.stringify(cur.map(clean)) !== JSON.stringify(c.msgs)) archive(pid);
      X.S.chatLog[pid] = c.msgs.map((m) => ({ r: m.r, h: m.h }));
      try { const C = window.SEOAGENT && window.SEOAGENT.convo(); if (C) delete C[pid]; } catch (err) { /* ignore */ }
      store.set(KA(id), store.get(KA(id), []).filter((x) => x.id !== c.id)); // it is the open conversation now
      closeHist(); try { X.render(); } catch (err) { /* ignore */ } save(true);
    }
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.getElementById('agu-hist')) closeHist(); });
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-agu="new"]'); if (!b) return;
    const X = window.SEO; if (!X || !X.S) return;
    try { archive(X.S.pid); } catch (err) { /* history is a convenience */ }
    X.S.chatLog[X.S.pid] = [];
    try { const C = window.SEOAGENT && window.SEOAGENT.convo(); if (C) delete C[X.S.pid]; } catch (err) { /* ignore */ }
    const log = document.getElementById('so-log'); if (log) log.innerHTML = '';
    try { X.render(); } catch (err) { /* ignore */ }
    setTimeout(() => { apply(); save(true); }, 50);
  });
  // No flicker (2026-10-27): when the dashboard redraws the assistant panel, the look is restored in the same frame
  // (MutationObserver callbacks run before the browser paints), and SEO.chat.render is followed by apply() directly.
  // apply() only writes when something differs, so it settles after one pass.
  let t = 0;
  const inChat = (m) => { const n = m.target; return !!(n && n.closest && n.closest('#so-chat')); };
  new MutationObserver((ms) => { if (ms.some(inChat)) { apply(); return; } clearTimeout(t); t = setTimeout(apply, 30); }).observe(document.documentElement, { childList: true, subtree: true });
  function hookRender() {
    const X = window.SEO; if (!X || !X.chat || typeof X.chat.render !== 'function' || X.chat.render._agu) return;
    const orig = X.chat.render;
    const f = function () { const r = orig.apply(this, arguments); apply(); return r; };
    f._agu = true; X.chat.render = f;
  }
  async function tick() {
    const gate = document.getElementById('seoos-gate'); if (gate && !gate.hidden) return;
    if (!status) { try { const r = await fetch('/api/ai', { credentials: 'same-origin' }); status = await r.json(); } catch (e) { status = { configured: false }; } }
    hookRender(); apply();
  }
  setInterval(tick, 1500); setTimeout(tick, 500);
})();
