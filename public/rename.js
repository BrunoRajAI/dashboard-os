/* Dashboard OS — product name (renamed from "SEO OS" on 2026-10-27). Loads last.
   The compiled dashboard bundle and some add-ons still contain the old name, so this shows "Dashboard OS" everywhere on
   the page (sidebar brand, labels, notes, AI answers, tooltips) and in downloaded HTML reports and their file names.
   Internal identifiers (window.SEO, seoos_ cookies and storage keys, CSS classes) are unchanged on purpose, so sessions,
   saved settings and approval queues keep working. */
(function () {
  'use strict';
  const NAME = 'Dashboard OS';
  const RE = /SEO OS/g;
  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'NOSCRIPT']);
  const ATTRS = ['title', 'aria-label', 'placeholder', 'alt'];

  function fix() {
    if (!document.body) return;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeValue.indexOf('SEO OS') < 0 || (n.parentNode && SKIP.has(n.parentNode.nodeName)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const list = []; while (w.nextNode()) list.push(w.currentNode);
    list.forEach((n) => { n.nodeValue = n.nodeValue.replace(RE, NAME); });
    document.querySelectorAll(ATTRS.map((a) => '[' + a + '*="SEO OS"]').join(',')).forEach((el) => ATTRS.forEach((a) => {
      const v = el.getAttribute(a); if (v && v.indexOf('SEO OS') >= 0) el.setAttribute(a, v.replace(RE, NAME));
    }));
    document.querySelectorAll('.so-brand .mark').forEach((m) => { if (m.textContent === 'S') m.textContent = 'D'; });
    if (document.title.indexOf('SEO OS') >= 0) document.title = document.title.replace(RE, NAME);
    const X = window.SEO;
    if (X && X.exportName && !X.exportName._dn) {
      const o = X.exportName;
      const f = function () { return String(o.apply(this, arguments)).replace(/^seo-os_/, 'dashboard-os_'); };
      f._dn = true; X.exportName = f;
    }
  }

  // downloaded HTML reports: rename inside the file as it is created
  if (window.Blob && !window.Blob._dn) {
    const OB = window.Blob;
    const NB = function (parts, opts) {
      if (opts && /text\/html/i.test(opts.type || '') && Array.isArray(parts)) parts = parts.map((p) => (typeof p === 'string' ? p.replace(RE, NAME) : p));
      return new OB(parts, opts);
    };
    NB.prototype = OB.prototype; NB._dn = true;
    window.Blob = NB;
  }

  let t = 0;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(fix, 80); }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  setInterval(fix, 2000); setTimeout(fix, 100);
})();
