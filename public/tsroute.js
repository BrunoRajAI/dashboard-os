/* SEO OS — TypeSafe routing in front of Claude for the dashboard assistant (added 2026-10-22).
   Built with the TypeSafe skill's intent-routing and "find and judge evidence" patterns: before an assistant question
   goes to Claude (/api/ai, mode "chat"), one TypeSafe System One request (via /api/google/data, kind "tsroute") judges:
     - intent: metric definition vs data question vs other,
     - which metric it is about,
     - whether it depends on earlier messages,
     - which of the view's data sources are relevant (one yes/no probability each).
   Code then decides:
     - confident metric definitions are answered from the dashboard's own metric definitions (no Claude call),
     - otherwise Claude receives only the relevant data sources (KPIs, period and property always stay), and the chat
       history only when the question refers back to it.
   Anything unexpected (no TYPESAFE_API_KEY, Google not connected, TypeSafe error or timeout) sends the original
   request unchanged. Only the question (with property names masked) and generic source / metric labels go to TypeSafe. */
(function () {
  'use strict';
  const KEEP_AT = 0.35;           // keep a data source when P(needed) >= this
  const DEF_INTENT = 0.75, DEF_METRIC = 0.6; // confidence needed to answer a definition locally
  const HIST_AT = 0.5;            // keep chat history when P(follow-up) >= this
  const ls = { get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } } };
  const LABEL = {
    rank_history: 'Semrush monthly history of estimated organic traffic, ranking keywords and positions',
    keywords: 'Semrush list of keywords the site ranks for, with position, search volume, URL and intent',
    pages: 'Semrush top pages by estimated organic traffic',
    competitors: 'Semrush organic competitors and their overlap with the site',
    gap: 'Semrush keyword gap between the site and its competitors',
    questions: 'Semrush question-type keywords the site ranks for',
    country_ranks: 'Semrush rankings and estimated traffic by country',
    pt_cur: 'Semrush position tracking results for the current period (tracked keywords, positions, AI Overview presence)',
    pt_cmp: 'Semrush position tracking results for the comparison period',
    audit_info: 'Semrush site audit: technical SEO issues and counts',
    audit_meta: 'Semrush site audit summary: crawl date, pages crawled, health score',
    bl_overview: 'Semrush backlink overview: backlinks, referring domains, authority',
    bl_history: 'Semrush backlink history over time',
    refdomains: 'Semrush list of referring domains linking to the site',
    fp_search_console: 'Google Search Console top search queries with clicks, impressions, CTR and position',
    fp_ga4_channels: 'GA4 sessions, users, key events, form fills and revenue by traffic channel (organic, direct, social, referral, paid)',
  };
  const lbl = (id) => LABEL[id] || id.replace(/^fp_/, '').replace(/_/g, ' ');
  const stats = () => ls.get('ts_stats', { routed: 0, local: 0, savedChars: 0, tsTokens: 0 });
  let off = false; // set after a "not configured" reply, until the page reloads

  function mask(q, ctx) {
    let s = String(q || '');
    const names = [];
    (ctx.properties || []).forEach((p) => { if (p.domain) names.push(p.domain, p.domain.replace(/^www\./, '').split('.')[0]); if (p.name) names.push(p.name); });
    if (ctx.property) names.push(ctx.property.domain, ctx.property.name);
    [...new Set(names.filter((n) => n && n.length >= 3))].sort((a, b) => b.length - a.length).forEach((n) => { s = s.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), 'the site'); });
    return s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]').slice(0, 1000);
  }
  const jsonResponse = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { 'Content-Type': 'application/json' } });

  function definitionAnswer(key, ctx) {
    const D = window.SEO && window.SEO.DEF && window.SEO.DEF[key]; if (!D) return null;
    const k = (ctx.kpis || []).find((x) => x.key === key);
    const lines = ['**' + D.label + '**', D.def || ''];
    if (D.calc) lines.push('- **How it is calculated:** ' + D.calc);
    if (D.why) lines.push('- **Why it matters:** ' + D.why);
    (D.limits || []).slice(0, 3).forEach((l) => lines.push('- **Limit:** ' + l));
    if (k && k.value != null) lines.push('- **This view:** ' + k.value + (k.compare != null ? ' (comparison period: ' + k.compare + ')' : '') + (k.period ? ', ' + k.period : ''));
    if (D.next) lines.push('- **Next step:** ' + D.next);
    return lines.filter(Boolean).join('\n');
  }

  const orig = window.fetch.bind(window);
  window.fetch = async function (url, opt) {
    if (off || url !== '/api/ai' || !opt || String(opt.method || '').toUpperCase() !== 'POST' || typeof opt.body !== 'string') return orig(url, opt);
    let b; try { b = JSON.parse(opt.body); } catch (e) { return orig(url, opt); }
    if (!b || b.mode !== 'chat' || !b.context || !b.question) return orig(url, opt);
    const ctx = b.context;
    const fp = ctx.first_party || {};
    const items = Object.keys(ctx.sources || {}).map((id) => ({ id, label: lbl(id) }));
    if (fp.search_console) items.push({ id: 'fp_search_console', label: lbl('fp_search_console') });
    if (fp.ga4_channels) items.push({ id: 'fp_ga4_channels', label: lbl('fp_ga4_channels') });
    const kpis = (ctx.kpis || []).map((k) => ({ key: k.key, label: k.label }));
    let R;
    try {
      const r = await orig('/api/google/data', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'tsroute', question: mask(b.question, ctx), items, kpis, history: (b.history || []).length > 0 }) });
      if (r.status === 503) { off = true; return orig(url, opt); }
      if (!r.ok) return orig(url, opt);
      R = await r.json();
    } catch (e) { return orig(url, opt); }
    const S = stats(); S.tsTokens += (R.usage && R.usage.input_tokens) || 0;

    // 1) confident metric definition: answer from the dashboard's own definitions, no Claude call
    if (R.intent && R.intent.choice === 'metric_definition' && R.intent.confidence >= DEF_INTENT && R.metric && R.metric.choice !== 'none' && R.metric.confidence >= DEF_METRIC) {
      const ans = definitionAnswer(R.metric.choice, ctx);
      if (ans) {
        S.local++; S.savedChars += opt.body.length; ls.set('ts_stats', S);
        return jsonResponse({ answer: ans, actions: [{ name: 'explain_metric', args: [R.metric.choice] }], findings: [], data_gaps: [], model: 'Dashboard metric definitions · routed by TypeSafe · no Claude call', at: new Date().toISOString() });
      }
    }

    // 2) send Claude only the relevant data sources (and history only for follow-ups)
    const keep = R.keep || {};
    const ids = items.map((x) => x.id);
    let kept = ids.filter((id) => keep[id] == null || keep[id] >= KEEP_AT);
    if (!kept.length && ids.length) kept = ids.slice().sort((a, c) => (keep[c] || 0) - (keep[a] || 0)).slice(0, 2);
    const dropped = ids.filter((id) => !kept.includes(id));
    const nb = JSON.parse(opt.body);
    dropped.forEach((id) => {
      if (id === 'fp_search_console') delete nb.context.first_party.search_console;
      else if (id === 'fp_ga4_channels') delete nb.context.first_party.ga4_channels;
      else delete nb.context.sources[id];
    });
    let histDropped = false;
    if ((nb.history || []).length && R.followup != null && R.followup < HIST_AT) { nb.history = []; histDropped = true; }
    if (dropped.length) nb.context.routing = { note: 'To save tokens, only the data sources judged relevant to this question are included. If a missing source is needed, say so in data_gaps instead of guessing.', omitted_sources: dropped.map(lbl) };
    const body = JSON.stringify(nb);
    const saved = Math.max(0, opt.body.length - body.length);
    S.routed++; S.savedChars += saved; ls.set('ts_stats', S);
    const res = await orig(url, Object.assign({}, opt, { body }));
    if (!res.ok) return res;
    let j; try { j = await res.clone().json(); } catch (e) { return res; }
    j.model = (j.model || 'Claude') + ' · context routed by TypeSafe: ' + kept.length + ' of ' + ids.length + ' data sources' + (histDropped ? ', no history' : '') + ' · ~' + Math.round(saved / 4).toLocaleString('en-US') + ' fewer input tokens';
    return jsonResponse(j);
  };
  window.SEOTS = { stats, reset: () => ls.set('ts_stats', { routed: 0, local: 0, savedChars: 0, tsTokens: 0 }) };
})();
