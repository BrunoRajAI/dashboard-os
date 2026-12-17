/* Dashboard OS - data request / report pipeline loader (v5, 2026-10-30).
   The pipeline itself (source: src/evreport-main.js) is shipped minified and gzipped as public/a/evrm1-3.bin;
   scripts/build.js checks that it, this loader and the shared core (rcore.js, generated from api/_rcore.js) carry the same MAPPING_VERSION.
   This loader runs before report.js and agentbot.js, so it registers the chat listeners first. Once the module has
   loaded, events go to its handlers (one intent router for every data request). Before that, a message that looks
   like a data request (RCORE.quickIntent) is held - once, even if Enter and the send button both fire - and handed to
   the module when it loads; anything the module does not take goes to the assistant agent. Nothing is ever sent to
   the old report builder, and if the module cannot load the person is told so. */
(function () {
  'use strict';
  var VERSION = 'r8-2026-11-07';
  var PARTS = ['/a/evrm1.bin', '/a/evrm2.bin', '/a/evrm3.bin', '/a/evrm4.bin'];
  var held = [], failed = null, loaded = false;
  var esc = function (t) { return String(t).replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }); };
  var tell = function (text) { try { var S = window.SEO.S; var L = (S.chatLog[S.pid] = S.chatLog[S.pid] || []); L.push({ r: 'u', h: esc(text) }, { r: 'a', h: '<div class="rp-msg"><b>Not answered.</b> The data and report module did not load (' + esc(failed) + '). Reload the page and try again. Nothing was reported or estimated.</div>' }); window.SEO.render(); } catch (e) { /* ignore */ } };
  var note = function (text) { try { var S = window.SEO.S; var L = (S.chatLog[S.pid] = S.chatLog[S.pid] || []); L.push({ r: 'u', h: esc(text) }, { r: 'a', h: '<div class="rp-msg muted" data-evr-held="1">Queued: the data module is still loading; your request runs as soon as it is ready.</div>' }); window.SEO.render(); } catch (e) { /* ignore */ } };
  var hold = function (text) {
    if (failed) { tell(text); return; }
    if (held.some(function (h) { return h.text === text && Date.now() - h.at < 4000; })) return; // Enter + click for one message
    held.push({ text: text, at: Date.now() }); note(text);
  };
  var M = function () { return window.SEOEVREPORT && window.SEOEVREPORT._key && window.SEOEVREPORT.version === VERSION ? window.SEOEVREPORT : null; };
  var ready = function () { var S = window.SEO; return !!(S && S.S && S.curModel && window.dash && S.render); };
  var looksData = function (t) { try { return window.RCORE && window.RCORE.quickIntent ? window.RCORE.quickIntent(t) === 'hold' : /\b(report|reporting|pdf|export|download|table)\b/i.test(t); } catch (e) { return false; } };
  window.addEventListener('keydown', function (e) {
    var m = M(); if (m) return m._key(e);
    var ta = e.target; if (!ta || ta.id !== 'so-chat-in' || e.key !== 'Enter' || e.shiftKey || !ready()) return;
    var text = ta.value.trim(); if (!text || !looksData(text)) return;
    e.preventDefault(); e.stopImmediatePropagation(); ta.value = ''; hold(text);
  }, true);
  window.addEventListener('click', function (e) {
    var m = M(); if (m) return m._click(e);
    if (!ready() || !e.target.closest) return;
    var ex = e.target.closest('[data-act="export-top"]');
    var b = e.target.closest('[data-act="chat-send"], [data-act="chat-sugg"]');
    var ta = document.getElementById('so-chat-in');
    var text = ex ? 'Create a full SEO report for the selected period' : b ? (b.dataset.act === 'chat-sugg' ? b.dataset.q || '' : (ta ? ta.value : '')).trim() : '';
    if (!text || (!ex && !looksData(text))) return;
    e.preventDefault(); e.stopImmediatePropagation(); if (b && b.dataset.act === 'chat-send' && ta) ta.value = ''; hold(text);
  }, true);
  var flush = function () {
    var m = M(); var list = held.splice(0);
    list.forEach(function (h) {
      try { var S = window.SEO.S; var L = S.chatLog[S.pid] || []; for (var i = L.length - 1; i >= 0; i--) { if (L[i].r === 'u' && L[i].h === esc(h.text)) { L.splice(i, 2); break; } } } catch (e) { /* ignore */ }
      var taken = false; try { taken = m.take(h.text); } catch (e) { taken = false; }
      if (!taken) { if (window.SEOAGENT && typeof window.SEOAGENT.run === 'function') window.SEOAGENT.run(h.text); else { var ta = document.getElementById('so-chat-in'); if (ta && !ta.value) ta.value = h.text; } }
    });
  };
  var fail = function (why) { failed = why; window.SEOEVREPORT_ERROR = window.SEOEVREPORT_ERROR || why; held.splice(0).forEach(function (h) { tell(h.text); }); if (window.console) console.error('Data and report module did not load: ' + failed); };
  if (!window.RCORE || window.RCORE.MAPPING_VERSION !== VERSION) { fail('shared core ' + (window.RCORE ? window.RCORE.MAPPING_VERSION : 'missing') + ' does not match the loader (' + VERSION + ')'); return; }
  Promise.all(PARTS.map(function (p) { return fetch(p + '?v=' + VERSION, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('missing ' + p); return r.arrayBuffer(); }); }))
    .then(function (bufs) { return new Response(new Blob(bufs).stream().pipeThrough(new DecompressionStream('gzip'))).text(); })
    .then(function (code) {
      var s = document.createElement('script');
      s.onload = function () { loaded = true; if (!M()) { fail(window.SEOEVREPORT_ERROR || 'the module version does not match the loader'); return; } flush(); };
      s.onerror = function () { fail('the module could not start'); };
      s.src = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      document.head.appendChild(s);
    })
    .catch(function (err) { fail(err.message || 'load error'); });
})();
