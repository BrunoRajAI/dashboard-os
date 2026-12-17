/* Dashboard OS - report core (added 2026-10-30). One file, used by the server (api/_report.js) and the page
   (public/rcore.js is generated from this file by scripts/build.js during the Vercel build, and the build fails
   when a committed copy differs; edit only api/_rcore.js).
   Pipeline: validated report spec -> source-specific query plan -> raw API responses -> canonical dataset
   (mapped by the returned headers, never by array position) -> calculations -> validation.
   Rules kept here so every entry point behaves the same:
   - GA4 sessions, Search Console clicks and Semrush estimates are different sources and are never substituted.
   - Events are counted by exact, case-sensitive name and never merged; key events only when asked for.
   - Sessions are queried on their own (channel filter only, no event filter).
   - A value is "ok" (returned), "zero" (the query worked and returned no row for a period that has data),
     "no_data" (GA4 has no data at all for that period) or "error" (the query failed).
   - Numbers are calculated here and rounded only for display. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RCORE = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MAPPING_VERSION = 'r8-2026-11-07';
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const EVENT_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
  const EVENT_MODES = ['none', 'named', 'all'];
  const GSC_TZ = 'America/Los_Angeles';

  /* ---------- vocabulary ---------- */
  // additive: true when per-day / per-row values add up to the period total (event counts, revenue, views).
  // Sessions and users are not additive: GA4 estimates them as unique counts (session IDs / user IDs, HyperLogLog++),
  // so each row is its own estimate and rows need not add up to the period estimate.
  const GA4_METRICS = {
    sessions: { label: 'Sessions', kind: 'n', additive: false },
    totalUsers: { label: 'Users', kind: 'n', additive: false },
    newUsers: { label: 'New users', kind: 'n', additive: false },
    engagedSessions: { label: 'Engaged sessions', kind: 'n', additive: false },
    engagementRate: { label: 'Engagement rate', kind: 'r', additive: false },
    bounceRate: { label: 'Bounce rate', kind: 'r', additive: false, inv: true },
    averageSessionDuration: { label: 'Avg. session duration', kind: 's', additive: false },
    screenPageViews: { label: 'Views', kind: 'n', additive: true },
    keyEvents: { label: 'Key events (all key events combined)', kind: 'n', additive: true },
    totalRevenue: { label: 'Revenue', kind: 'm', additive: true },
    transactions: { label: 'Transactions', kind: 'n', additive: true },
    ecommercePurchases: { label: 'E-commerce purchases', kind: 'n', additive: true },
    activeUsers: { label: 'Active users', kind: 'n', additive: false },
    eventCount: { label: 'Event count (all events)', kind: 'n', additive: true },
  };
  const GA4_DIMS = { deviceCategory: 'Device', country: 'Country', region: 'Region', city: 'City', landingPage: 'Landing page', sessionSource: 'Source', sessionMedium: 'Medium', sessionSourceMedium: 'Source / medium', sessionDefaultChannelGroup: 'Channel', sessionCampaignName: 'Campaign', newVsReturning: 'New vs returning', browser: 'Browser', operatingSystem: 'Operating system' };
  const GSC_METRICS = { clicks: { label: 'Clicks', kind: 'n' }, impressions: { label: 'Impressions', kind: 'n' }, ctr: { label: 'CTR', kind: 'r' }, position: { label: 'Avg. position', kind: 'p' } };
  const GSC_DIMS = { query: 'Query', page: 'Page', date: 'Date', device: 'Device', country: 'Country' };
  const CHANNELS = ['Organic Search', 'Paid Search', 'Direct', 'Referral', 'Organic Social', 'Paid Social', 'Email', 'Display', 'Affiliates', 'Organic Video', 'Paid Video', 'Organic Shopping', 'Paid Shopping', 'Paid Other', 'Cross-network', 'SMS', 'Mobile Push Notifications', 'Audio', 'AI Assistant', 'Unassigned'];
  const SECTIONS = {
    search_console: 'Search Console totals', top_queries: 'Top search queries', top_pages: 'Top pages in search', query_movers: 'Queries gaining / losing clicks',
    commercial_queries: 'Commercial queries in positions 4–20', weak_ctr_queries: 'High-impression queries with low CTR', weak_ctr_pages: 'High-impression pages with weak CTR',
    brand_split: 'Branded vs non-branded search', page_checks: 'Priority page checks', actions: 'Recommended actions', semrush: 'Semrush estimates', ai_visibility: 'AI answer visibility',
    position_bands: 'Queries by average-position band', gsc_trend: 'Organic search trend: clicks and impressions by day', gsc_efficiency: 'SEO efficiency: CTR and average position by day',
    query_table: 'Query performance table', blog_pages: 'Blog landing page performance',
  };
  const GSC_SECTIONS = ['search_console', 'top_queries', 'top_pages', 'query_movers', 'commercial_queries', 'weak_ctr_queries', 'weak_ctr_pages', 'brand_split', 'position_bands', 'gsc_trend', 'gsc_efficiency', 'query_table', 'blog_pages'];
  /* report features: application behaviour, not API metrics (added r6). Implemented by the report page (KIT) or the dashboard. */
  const FEATURES = { date_control: 'Date range selector', country_filter: 'Country filter', search_type_filter: 'Search type filter', page_filter: 'Landing page filter', sort: 'Sorting', filter: 'Filtering', download_csv: 'CSV download', download_excel: 'Excel download', no_data: 'No Data states' };
  const SEARCH_TYPES = { web: 'Web', image: 'Image', video: 'Video', news: 'News' };
  const RATE_BASIS = { event_count: 'event-count-based conversion percentage (event count ÷ sessions × 100; repeated events in one session all count)', session: 'session-based conversion percentage (sessions with at least one of the event ÷ sessions × 100)' };

  /* ---------- small helpers ---------- */
  const D0 = (s) => new Date(s + 'T00:00:00Z');
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (x) => x.getUTCFullYear() + '-' + pad(x.getUTCMonth() + 1) + '-' + pad(x.getUTCDate());
  const addDay = (d, n) => { const x = D0(d); x.setUTCDate(x.getUTCDate() + n); return ymd(x); };
  const nDays = (r) => Math.round((D0(r.end) - D0(r.start)) / 864e5) + 1;
  const days = (a, b) => { const o = []; if (!a || !b) return o; for (let d = a; d <= b && o.length < 800; d = addDay(d, 1)) o.push(d); return o; };
  const validRange = (r) => !!(r && ISO.test(r.start) && ISO.test(r.end) && !isNaN(D0(r.start)) && !isNaN(D0(r.end)) && r.start <= r.end && nDays(r) <= 550);
  const uniq = (a) => [...new Set(a)];
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
  const rootOf = (d) => String(d || '').toLowerCase().replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '');
  function stable(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  }
  const shiftBack = (r, k) => { const n = nDays(r); return { start: addDay(r.start, -n * k), end: addDay(r.end, -n * k) }; };

  /* ---------- calculations (rounded only for display) ---------- */
  /** Percentage num / den x 100. value null when either side is missing; na when the denominator is 0. */
  function pct(n, d) {
    if (n == null || d == null) return { n, d, value: null, na: false };
    if (d === 0) return { n, d, value: null, na: true };
    return { n, d, value: (n / d) * 100, na: false };
  }
  const fmtPct = (p, dp) => (!p ? '—' : p.na ? 'N/A' : p.value == null ? '—' : p.value.toFixed(dp == null ? 2 : dp) + '%');
  /** Change from b (earlier) to a (later). */
  function change(a, b) {
    if (a == null || b == null) return { abs: null, pct: null, na: false };
    return { abs: a - b, pct: b === 0 ? null : ((a - b) / b) * 100, na: b === 0 && a !== 0 };
  }
  const shortfall = (target, actual) => (actual == null || target == null ? null : Math.max(target - actual, 0));

  /* ---------- spec ---------- */
  /** Periods the spec asks for, with stable ids: cur, cmp, t1..tN (earlier periods of the same length). */
  function periodsOf(spec) {
    const out = [{ id: 'cur', role: 'current', start: spec.cur.start, end: spec.cur.end }];
    if (spec.cmp) out.push({ id: 'cmp', role: 'comparison', start: spec.cmp.start, end: spec.cmp.end });
    for (let i = 1; i <= (spec.trend || 0); i++) {
      const w = shiftBack(spec.cur, i); const same = out.find((p) => p.start === w.start && p.end === w.end);
      if (same) { same.trendIndex = i; continue; }
      out.push({ id: 't' + i, role: 'trend', trendIndex: i, start: w.start, end: w.end });
    }
    return out.slice(0, 10);
  }
  const needsGsc = (spec) => !!spec.gscQuery || (spec.sections || []).some((s) => GSC_SECTIONS.includes(s) || s === 'page_checks');
  const needsGa4 = (spec) => spec.ga4 !== false;
  /** Validate and normalise a report spec. Never throws; returns errors (block the run), warnings and the clean spec. */
  /* ---------- r8 (2026-11-07): report filters, one model for GA4 and Search Console ----------
     {dim: 'device' | 'page', op: 'exact' | 'begins' | 'contains', value}. device -> GA4 deviceCategory / Search Console
     device; page -> GA4 landingPage (the session's first page) / Search Console page (matched on the path). Validated in
     validateSpec, written into every scoped query by plan(), verified by checkPlan(), carried by resolveFollowUp(). */
  const DEVICES = ['mobile', 'desktop', 'tablet'];
  const FOPS = { exact: { ga4: 'EXACT', label: 'is' }, begins: { ga4: 'BEGINS_WITH', label: 'begins with' }, contains: { ga4: 'CONTAINS', label: 'contains' } };
  const reEsc = (x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /** A page path for a filter: a path, or an http(s) URL on the website itself or its www. host (query string dropped). */
  function pagePathOf(value, domain) {
    let v = String(value == null ? '' : value).trim(); const dom = rootOf(domain || '');
    if (/^https?:\/\//i.test(v)) {
      let u; try { u = new URL(v); } catch (e) { return { error: 'A page filter must be a path starting with / or a full URL on ' + dom + '.' }; }
      const h = u.hostname.toLowerCase(); if (!dom || (h !== dom && h !== 'www.' + dom)) return { error: 'That page is not on ' + (dom || 'this website') + '.' };
      v = u.pathname || '/';
    } else v = v.replace(/[?#].*$/, '');
    if (!v.startsWith('/')) return { error: 'A page filter must be a path starting with / or a full URL on ' + dom + '.' };
    if (v.length > 200 || /[\s<>"'`\\]/.test(v)) return { error: 'Not a valid page path: ' + v.slice(0, 60) + '.' };
    return { path: v };
  }
  const ga4Expr = (f) => ({ filter: { fieldName: f.dim === 'device' ? 'deviceCategory' : 'landingPage', stringFilter: { matchType: FOPS[f.op].ga4, value: f.value, caseSensitive: f.dim !== 'device' } } });
  function gscFilter(f) {
    if (f.dim === 'device') return { dimension: 'device', operator: 'equals', expression: f.value.toUpperCase() };
    if (f.op === 'contains') return { dimension: 'page', operator: 'contains', expression: f.value };
    return { dimension: 'page', operator: 'includingRegex', expression: '^https?://[^/]+' + reEsc(f.value) + (f.op === 'exact' ? '(?:[?#].*)?$' : '') };
  }
  function describeFilters(filters, src) {
    return (filters || []).map((f) => (f.dim === 'device' ? 'device = ' + f.value : (src === 'gsc' ? 'page path ' : src === 'ga4' ? 'landing page ' : 'page ') + FOPS[f.op].label + ' ' + f.value)).join('; ');
  }
  const andAll = (a, b) => (!a ? b : a.andGroup ? { andGroup: { expressions: a.andGroup.expressions.concat([b]) } } : { andGroup: { expressions: [a, b] } });
  function applyFilters(P, filters) {
    if (!filters || !filters.length) return P;
    P.ga4.forEach((q) => { if (q.scope === 'none') return; filters.forEach((f) => { q.body.dimensionFilter = andAll(q.body.dimensionFilter, ga4Expr(f)); }); q.purpose += ' · filter: ' + describeFilters(filters, 'ga4'); });
    P.gsc.forEach((q) => { const g = (q.body.dimensionFilterGroups = q.body.dimensionFilterGroups || []); if (!g.length) g.push({ groupType: 'and', filters: [] }); filters.forEach((f) => g[0].filters.push(gscFilter(f))); q.purpose += ' · filter: ' + describeFilters(filters, 'gsc'); });
    return P;
  }
  const MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function rangeLbl(r) {
    if (!r) return 'none'; const a = r.start.split('-').map(Number), b = r.end.split('-').map(Number);
    if (a[0] === b[0] && a[1] === b[1]) return (a[2] === b[2] ? a[2] : a[2] + '–' + b[2]) + ' ' + MONS[a[1] - 1] + ' ' + a[0];
    return a[2] + ' ' + MONS[a[1] - 1] + ' ' + a[0] + ' – ' + b[2] + ' ' + MONS[b[1] - 1] + ' ' + b[0];
  }
  /** Field-by-field difference between two core specs, in the words the scope card uses. */
  function diffSpecs(prev, next) {
    const fv = (s, k) => {
      const F = (d) => (s.filters || []).find((f) => f.dim === d); const list = (a) => (a && a.length ? a.join(', ') : 'none');
      switch (k) {
        case 'website': return (s.site && s.site.domain) || 'none';
        case 'period': return rangeLbl(s.cur);
        case 'comparison': return rangeLbl(s.cmp);
        case 'channel': return s.channels && s.channels.length ? s.channels.join(', ') : 'all traffic';
        case 'device filter': return F('device') ? F('device').value : 'none';
        case 'page filter': { const f = F('page'); return !f ? 'none' : f.op === 'exact' ? f.value : FOPS[f.op].label + ' ' + f.value; }
        case 'events': return s.eventMode === 'all' ? 'all recorded events' : list((s.events || []).map((e) => e.name));
        case 'metrics': return list(s.metrics);
        case 'breakdowns': return list(s.breakdowns);
        case 'sections': return list(s.sections);
        case 'conversion basis': return s.rateBasis || 'event_count';
        case 'sorting': return s.sort ? s.sort.by + ' ' + s.sort.dir : 'none';
        case 'targets': return list((s.targets || []).map((t) => t.metric + ' ' + t.value));
        default: return '';
      }
    };
    const FIELDS = ['website', 'period', 'comparison', 'channel', 'device filter', 'page filter', 'events', 'metrics', 'breakdowns', 'sections', 'conversion basis', 'sorting', 'targets'];
    const changed = [], kept = [];
    FIELDS.forEach((k) => { const a = fv(prev, k), b = fv(next, k); if (a !== b) changed.push({ field: k, from: a, to: b }); else if (b !== 'none' && b !== 'event_count' && k !== 'conversion basis') kept.push(k); });
    return { changed, kept };
  }
  const diffText = (d) => (!d || !d.changed.length ? 'No settings changed.' : 'Changed: ' + d.changed.map((c) => c.field + ' ' + c.from + ' → ' + c.to).join('; ') + '.' + (d.kept.length ? ' Kept: ' + d.kept.join(', ') + '.' : ''));
  function validateSpec(input, ctx) {
    ctx = ctx || {};
    const e = [], w = [], s = {};
    const i = input && typeof input === 'object' ? input : {};
    s.v = 2;
    s.site = i.site && typeof i.site === 'object' ? { pid: String(i.site.pid || ''), domain: rootOf(i.site.domain), name: String(i.site.name || '').slice(0, 80) } : null;
    if (!s.site || !s.site.domain) e.push('No website was chosen.');
    s.ids = { ga4: i.ids && /^properties\/\d+$/.test(String(i.ids.ga4 || '')) ? String(i.ids.ga4) : null, gsc: i.ids && /^(sc-domain:[a-z0-9.-]+|https?:\/\/\S+)$/i.test(String(i.ids.gsc || '')) ? String(i.ids.gsc) : null };
    s.cur = i.cur && validRange(i.cur) ? { start: i.cur.start, end: i.cur.end } : null;
    if (!s.cur) e.push('The reporting period is missing or not valid (inclusive YYYY-MM-DD start and end, at most 550 days).');
    s.cmp = i.cmp ? (validRange(i.cmp) ? { start: i.cmp.start, end: i.cmp.end } : (e.push('The comparison period is not valid.'), null)) : null;
    s.cmpKind = ['explicit', 'previous_period', 'previous_month', 'previous_year'].includes(i.cmpKind) && s.cmp ? i.cmpKind : s.cmp ? 'explicit' : 'none';
    s.trend = Math.max(0, Math.min(8, parseInt(i.trend, 10) || 0));
    if (s.cur && ctx.today) { if (s.cur.start > ctx.today) e.push('The reporting period starts in the future (' + s.cur.start + ').'); else if (s.cur.end >= ctx.today) w.push('The period includes today (' + ctx.today + ' in the property time zone), which is not complete.'); }
    s.channels = uniq((Array.isArray(i.channels) ? i.channels : []).map(String));
    const badCh = s.channels.filter((c) => !CHANNELS.includes(c)); if (badCh.length) e.push('Unknown channel: ' + badCh.join(', ') + '.');
    if (s.channels.length > 6) e.push('At most 6 channels per report.');
    s.events = []; (Array.isArray(i.events) ? i.events : []).forEach((x) => { const n = String((x && x.name) || x || '').trim(); if (!EVENT_RE.test(n)) { e.push('Not a valid GA4 event name: ' + n); return; } if (!s.events.some((y) => y.name === n)) s.events.push({ name: n, requested_as: String((x && x.requested_as) || n).slice(0, 80) }); });
    if (s.events.length > 10) e.push('At most 10 events per report.');
    // r16: three distinct event choices - none (no event breakdown), named (exact names), all (every event the property
    // recorded in the scope). Aggregate key events stay a separate metric (metrics: keyEvents).
    const em = i.eventMode == null ? (s.events.length ? 'named' : 'none') : String(i.eventMode);
    if (!EVENT_MODES.includes(em)) e.push('Event choice must be none, named or all (got ' + em.slice(0, 20) + ').');
    else if (em === 'named' && !s.events.length) e.push('Named events were chosen but no event name was given.');
    else if (em !== 'named' && s.events.length) e.push((em === 'all' ? 'All recorded events' : 'No event breakdown') + ' was chosen, but event names were also given (' + s.events.map((x) => x.name).join(', ') + '). Choose one.');
    s.eventMode = EVENT_MODES.includes(em) ? em : 'none';
    s.metrics = uniq((Array.isArray(i.metrics) ? i.metrics : []).map(String)).filter((m) => m !== 'sessions');
    const badM = s.metrics.filter((m) => !GA4_METRICS[m]); if (badM.length) e.push('Not a supported GA4 metric: ' + badM.join(', ') + '.');
    s.breakdowns = uniq((Array.isArray(i.breakdowns) ? i.breakdowns : []).map(String));
    const badD = s.breakdowns.filter((d) => !GA4_DIMS[d]); if (badD.length) e.push('Not a supported GA4 dimension: ' + badD.join(', ') + '.');
    if (s.breakdowns.length > 3) e.push('At most 3 breakdowns per report.');
    if (s.breakdowns.includes('sessionDefaultChannelGroup') && s.channels.length === 1) w.push('A channel breakdown with a single-channel filter has one row.');
    s.daily = !!i.daily;
    s.rateBasis = i.rateBasis === 'session' ? 'session' : 'event_count';
    if (s.rateBasis === 'session' && !s.events.length) { w.push('A session-based conversion rate needs at least one event; none was named.'); }
    s.sort = null;
    if (i.sort && typeof i.sort === 'object') {
      const by = String(i.sort.by || 'sessions'); const dir = i.sort.dir === 'asc' ? 'asc' : 'desc';
      const okBy = by === 'sessions' || (GA4_METRICS[by] && s.metrics.includes(by)) || (/^event:/.test(by) && s.events.some((x) => 'event:' + x.name === by));
      if (!okBy) e.push('Cannot sort by ' + by + ': it is not one of the requested metrics or events.');
      else if (!s.breakdowns.length) w.push('Sorting needs a breakdown; it was ignored.');
      else s.sort = { by, dir, dim: s.breakdowns.includes(i.sort.dim) ? i.sort.dim : s.breakdowns[0] };
    }
    s.limit = Math.max(1, Math.min(200, parseInt(i.limit, 10) || 25));
    s.targets = []; (Array.isArray(i.targets) ? i.targets : []).forEach((t) => { if (!t || !(+t.value > 0)) return; const m = String(t.metric || ''); if (m !== 'sessions' && !GA4_METRICS[m] && !s.events.some((x) => x.name === m)) { w.push('Target for ' + m + ' was dropped: it is not a requested metric or event.'); return; } if (!s.targets.some((x) => x.metric === m)) s.targets.push({ metric: m, value: +t.value, per: ['week', 'month', 'period'].includes(t.per) ? t.per : 'period' }); });
    s.sections = uniq((Array.isArray(i.sections) ? i.sections : []).map(String)).filter((x) => { if (!SECTIONS[x]) { w.push('Unknown section ignored: ' + x); return false; } return true; });
    if (s.sections.includes('query_movers') && !s.cmp) w.push('Query gains and losses need a comparison period; that section will say so.');
    s.posBands = []; (Array.isArray(i.posBands) ? i.posBands : []).forEach((b) => { const a = Number(b && b[0]), z = Number(b && b[1]); if (!(a >= 1 && z >= a && z <= 100)) { e.push('Not a valid average-position band: ' + JSON.stringify(b) + ' (expected [from, to] between 1 and 100).'); return; } if (!s.posBands.some((x) => x[0] === a && x[1] === z)) s.posBands.push([a, z]); });
    if (s.posBands.length > 6) e.push('At most 6 average-position bands.');
    if (s.sections.includes('position_bands') && !s.posBands.length) e.push('Average-position bands were requested but no range (for example 4–10) was given.');
    if (s.posBands.length && !s.sections.includes('position_bands')) s.sections.push('position_bands');
    s.features = uniq((Array.isArray(i.features) ? i.features : []).map(String)).filter((x) => { if (!FEATURES[x]) { w.push('Unknown report feature ignored: ' + x); return false; } return true; });
    const sc = i.gscScope && typeof i.gscScope === 'object' ? i.gscScope : {};
    s.gscScope = { type: SEARCH_TYPES[sc.type] ? sc.type : 'web', country: null, page: null };
    if (sc.type && !SEARCH_TYPES[sc.type]) e.push('Search type must be one of ' + Object.keys(SEARCH_TYPES).join(', ') + ' (got ' + String(sc.type).slice(0, 20) + ').');
    if (sc.country) { const cc = String(sc.country).toLowerCase(); if (/^[a-z]{3}$/.test(cc)) s.gscScope.country = cc; else e.push('Country must be an ISO 3166-1 alpha-3 code such as usa (got ' + String(sc.country).slice(0, 20) + ').'); }
    if (sc.page) { const pg = String(sc.page).trim(); let ok = false; try { const u = new URL(pg); ok = /^https?:$/.test(u.protocol) && s.site && (rootOf(u.hostname) === s.site.domain || rootOf(u.hostname).endsWith('.' + s.site.domain)); } catch (x) { ok = false; } if (ok) s.gscScope.page = pg.slice(0, 500); else e.push('The landing page filter must be a full URL on ' + (s.site ? s.site.domain : 'the website') + '.'); }
    s.filters = [];
    if (i.filters != null && !Array.isArray(i.filters)) e.push('Filters must be a list.');
    (Array.isArray(i.filters) ? i.filters : []).forEach((f) => {
      if (!f || typeof f !== 'object') { e.push('Not a valid filter.'); return; }
      const dim = String(f.dim || ''), op = String(f.op || 'exact');
      if (s.filters.some((x) => x.dim === dim)) { e.push('Only one device filter and one page filter per report.'); return; }
      if (dim === 'device') { const v = String(f.value || '').toLowerCase(); if (!DEVICES.includes(v) || op !== 'exact') { e.push('A device filter must be exactly mobile, desktop or tablet.'); return; } s.filters.push({ dim, op: 'exact', value: v }); }
      else if (dim === 'page') { if (!FOPS[op]) { e.push('A page filter must be exact, begins or contains.'); return; } const pp = pagePathOf(f.value, s.site && s.site.domain); if (pp.error) { e.push(pp.error); return; } s.filters.push({ dim, op, value: pp.path }); }
      else e.push('Unsupported filter: ' + dim.slice(0, 30) + ' (device and page are supported).');
    });
    if (s.filters.some((x) => x.dim === 'page') && s.gscScope.page) e.push('Use either the page filter or the selected landing page, not both.');
    s.ga4 = i.ga4 !== false;
    s.gscMetrics = uniq((Array.isArray(i.gscMetrics) ? i.gscMetrics : []).map(String)).filter((m) => { if (!GSC_METRICS[m]) { e.push('Not a Search Console metric: ' + m.slice(0, 30) + '.'); return false; } return true; });
    s.unsupported = uniq((Array.isArray(i.unsupported) ? i.unsupported : []).map((x) => String(x).slice(0, 240))).slice(0, 12);
    s.assumptions = uniq((Array.isArray(i.assumptions) ? i.assumptions : []).map((x) => String(x).slice(0, 300))).slice(0, 16);
    s.sources = { site: 'dashboard' }; if (i.sources && typeof i.sources === 'object') Object.keys(i.sources).slice(0, 20).forEach((k) => (s.sources[k] = String(i.sources[k]).slice(0, 200)));
    s.output = 'html';
    s.gscQuery = null;
    if (i.gscQuery && typeof i.gscQuery === 'object') {
      const gd = uniq((Array.isArray(i.gscQuery.dims) ? i.gscQuery.dims : []).map(String)).slice(0, 2);
      const badG = gd.filter((d) => !GSC_DIMS[d]); if (badG.length) e.push('Not a supported Search Console dimension: ' + badG.join(', ') + '.');
      const gf = []; (Array.isArray(i.gscQuery.filters) ? i.gscQuery.filters : []).slice(0, 4).forEach((f) => { if (!f || !['query', 'page', 'country', 'device'].includes(f.dim) || !GSC_OPS[f.op] || !String(f.expr || '').trim()) { e.push('Not a valid Search Console filter.'); return; } gf.push({ dim: f.dim, op: GSC_OPS[f.op], expr: String(f.expr).slice(0, 120) }); });
      const ob = ['clicks', 'impressions', 'ctr', 'position'].includes(i.gscQuery.orderBy) ? i.gscQuery.orderBy : 'clicks';
      s.gscQuery = { dims: gd.length ? gd : ['query'], filters: gf, orderBy: ob };
    }
    if (needsGa4(s) && !s.ids.ga4) w.push('GA4 is not linked to this website, so GA4 figures cannot be reported.');
    if (needsGsc(s) && !s.ids.gsc) w.push('Search Console is not linked to this website, so the Search Console sections cannot be produced.');
    if (s.ids.gsc && s.site && s.site.domain && rootOf(s.ids.gsc) !== s.site.domain && !rootOf(s.ids.gsc).endsWith('.' + s.site.domain)) e.push('The Search Console property ' + s.ids.gsc + ' does not belong to ' + s.site.domain + '.');
    return { spec: s, errors: e, warnings: w, ok: !e.length };
  }

  /* ---------- follow-ups ---------- */
  /** Apply a follow-up reading to the previous spec. Only fields the follow-up states change; everything else is
   *  carried over and listed. Settings that belonged to the previous website (targets, unknown events) are not
   *  silently kept when the website changes. */
  function resolveFollowUp(prev, r, ctx) {
    ctx = ctx || {};
    const s = JSON.parse(JSON.stringify(prev)); const changed = [], carried = [], notes = [], clarify = [];
    const siteChanged = !!(r.site && r.site.domain && rootOf(r.site.domain) !== rootOf(prev.site && prev.site.domain));
    if (siteChanged) { s.site = r.site; s.ids = { ga4: null, gsc: null }; changed.push('website'); } else carried.push('website');
    if (r.dates && r.dates.cur) {
      s.cur = r.dates.cur; changed.push('period');
      if (r.dates.cmp) { s.cmp = r.dates.cmp; s.cmpKind = r.dates.cmpKind || 'explicit'; changed.push('comparison'); }
      else if (r.dates.noCompare) { s.cmp = null; s.cmpKind = 'none'; changed.push('comparison (removed)'); }
      else if (prev.cmp && prev.cmpKind === 'previous_year') { s.cmp = { start: shiftYear(s.cur.start, -1), end: shiftYear(s.cur.end, -1) }; notes.push('Comparison kept as the same dates one year earlier.'); }
      else if (prev.cmp && (prev.cmpKind === 'previous_period' || prev.cmpKind === 'previous_month')) { const n = nDays(s.cur); s.cmp = { start: addDay(s.cur.start, -n), end: addDay(s.cur.start, -1) }; s.cmpKind = 'previous_period'; notes.push('Comparison kept as the previous period of the same length.'); }
      else if (prev.cmp) { s.cmp = null; s.cmpKind = 'none'; clarify.push({ id: 'cmp', question: 'The previous report compared with ' + prev.cmp.start + ' to ' + prev.cmp.end + '. What should the new period be compared with?', options: [{ label: 'The previous period of the same length', patch: { cmpMode: 'previous_period' } }, { label: 'The same dates last year', patch: { cmpMode: 'previous_year' } }, { label: 'Keep ' + prev.cmp.start + ' to ' + prev.cmp.end, patch: { cmp: prev.cmp, cmpKind: 'explicit' } }, { label: 'No comparison', patch: { cmpMode: 'none' } }] }); }
      if (r.dates.trend != null) s.trend = r.dates.trend;
    } else { carried.push('period'); if (r.dates && r.dates.cmp) { s.cmp = r.dates.cmp; s.cmpKind = r.dates.cmpKind || 'explicit'; changed.push('comparison'); } else if (r.dates && r.dates.noCompare) { s.cmp = null; s.cmpKind = 'none'; changed.push('comparison (removed)'); } else carried.push('comparison'); }
    if (r.channels && r.channels.present) { s.channels = r.channels.list.slice(); changed.push('channel'); } else carried.push('channel');
    if (r.events && r.events.list.length) {
      if (r.events.mode === 'add') { r.events.list.forEach((x) => { if (!s.events.some((y) => y.name === x.name)) s.events.push(x); }); changed.push('events (added)'); }
      else if (r.events.mode === 'remove') { s.events = s.events.filter((y) => !r.events.list.some((x) => x.name === y.name)); changed.push('events (removed)'); }
      else { s.events = r.events.list.slice(); changed.push('events'); }
      s.eventMode = s.events.length ? 'named' : 'none';
    } else if (r.events && (r.events.choice === 'all' || r.events.choice === 'none')) { s.events = []; s.eventMode = r.events.choice; changed.push(r.events.choice === 'all' ? 'events (all recorded)' : 'events (removed)'); } // r16
    else carried.push('events');
    ['metrics', 'breakdowns', 'sections'].forEach((k) => { if (r[k] && r[k].list.length) { s[k] = r[k].mode === 'add' ? uniq(s[k].concat(r[k].list)) : r[k].mode === 'remove' ? s[k].filter((x) => !r[k].list.includes(x)) : r[k].list.slice(); changed.push(k); } });
    if (r.daily != null) s.daily = r.daily;
    if (r.rateBasis) { s.rateBasis = r.rateBasis; changed.push('conversion basis'); }
    if (r.sort) { s.sort = r.sort; changed.push('sorting'); }
    if (r.limit) s.limit = r.limit;
    if (r.targets && r.targets.length) { s.targets = r.targets; changed.push('targets'); }
    else if (siteChanged && prev.targets && prev.targets.length) { s.targets = []; notes.push('Targets from the previous report (' + prev.targets.map((t) => t.metric + ' ' + t.value).join(', ') + ') belonged to ' + prev.site.domain + ' and were not carried over.'); }
    if (siteChanged && ctx.knownEvents) { const k = new Set(ctx.knownEvents); s.events.forEach((x) => { if (!k.has(x.name)) notes.push('Event ' + x.name + ' was not recorded by ' + r.site.domain + ' in the last 90 days.'); }); }
    // r8: filters {set: [filter], remove: ['device' | 'page']}; the follow-up shows the real field difference
    let FL = (s.filters || []).slice();
    if (r.filters) { (r.filters.remove || []).forEach((d) => { FL = FL.filter((f) => f.dim !== d); }); (r.filters.set || []).forEach((f) => { FL = FL.filter((g) => g.dim !== f.dim); FL.push({ dim: f.dim, op: f.op, value: f.value }); }); }
    s.filters = FL;
    s.assumptions = (prev.assumptions || []).filter((a) => !/^Carried over|^Changed in this follow-up|^Changed: |^No settings changed/.test(a));
    if (s.eventMode === 'named' && !s.events.length) s.eventMode = 'none'; else if (!s.eventMode) s.eventMode = s.events.length ? 'named' : 'none';
    const diff = diffSpecs(prev, s);
    notes.forEach((n) => s.assumptions.push(n));
    return { spec: s, diff, changed: diff.changed.map((c) => c.field), carried: diff.kept, notes, clarify };
  }
  const shiftYear = (d, n) => { const x = D0(d); x.setUTCFullYear(x.getUTCFullYear() + n); return ymd(x); };

  /* ---------- query planning ---------- */
  const chFilter = (channels) => (!channels.length ? null : channels.length === 1
    ? { filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { matchType: 'EXACT', value: channels[0], caseSensitive: true } } }
    : { filter: { fieldName: 'sessionDefaultChannelGroup', inListFilter: { values: channels.slice(), caseSensitive: true } } });
  const evFilter = (events) => (events.length ? { filter: { fieldName: 'eventName', inListFilter: { values: events.slice(), caseSensitive: true } } } : null);
  const andF = (a, b) => (a && b ? { andGroup: { expressions: [a, b] } } : a || b || null);
  const withF = (o, f) => (f ? Object.assign(o, { dimensionFilter: f }) : o);
  /** GA4 Data API requests for a spec. Each request carries a tag, its purpose and the periods it covers. */
  function planGA4(spec) {
    if (!spec.ids.ga4 || !needsGa4(spec)) return [];
    const P = periodsOf(spec), events = spec.events.map((e) => e.name), M = [{ name: 'sessions' }].concat(spec.metrics.map((name) => ({ name })));
    const allEv = spec.eventMode === 'all';
    // r16: "all recorded events" = eventName dimension with the channel filter only (no event-name filter)
    const chF = chFilter(spec.channels), evF = allEv ? null : evFilter(events), both = allEv ? chF : andF(chF, evF), evQ = allEv || !!evF, evScope = allEv ? 'channel+allevents' : 'channel+event';
    const dr = (list) => list.map((p) => ({ startDate: p.start, endDate: p.end, name: p.id }));
    const out = []; const chunks = []; for (let i = 0; i < P.length; i += 4) chunks.push(P.slice(i, i + 4));
    chunks.forEach((c, k) => out.push({ tag: 'T' + k, purpose: 'Sessions' + (spec.metrics.length ? ' and requested metrics' : '') + ' per period (channel filter only, no event filter)', periods: c.map((p) => p.id), scope: 'channel', body: withF({ dateRanges: dr(c), metrics: M, limit: 100 }, chF) }));
    if (evQ) chunks.forEach((c, k) => out.push({ tag: 'E' + k, purpose: allEv ? 'eventCount and sessions per event name and period, every event recorded (no event-name filter)' : 'eventCount and sessions with the event, per exact event name and period', periods: c.map((p) => p.id), scope: evScope, paginate: allEv || undefined, body: withF({ dateRanges: dr(c), dimensions: [{ name: 'eventName' }], metrics: [{ name: 'eventCount' }, { name: 'sessions' }], limit: allEv ? 10000 : 1000 }, both) }));
    if (evF) out.push({ tag: 'A', purpose: 'Check: each event on any channel in the current period (diagnostic only, not reported as a channel figure)', periods: ['cur'], scope: 'event', body: { dateRanges: dr([P[0]]), dimensions: [{ name: 'eventName' }], metrics: [{ name: 'eventCount' }], dimensionFilter: evF, limit: 1000 } });
    const span = { start: P.reduce((a, p) => (p.start < a ? p.start : a), P[0].start), end: P.reduce((a, p) => (p.end > a ? p.end : a), P[0].end) };
    out.push({ tag: 'L', purpose: 'Check: which days the property has any data (tells a confirmed zero from no data)', periods: P.map((p) => p.id), scope: 'none', body: { dateRanges: [{ startDate: span.start, endDate: span.end }], dimensions: [{ name: 'date' }], metrics: [{ name: 'eventCount' }], limit: 1000 } });
    if (spec.daily) {
      out.push({ tag: 'D', purpose: 'Daily sessions' + (spec.metrics.length ? ' and metrics' : '') + ' (same channel filter)', periods: ['cur'], scope: 'channel', body: withF({ dateRanges: dr([P[0]]), dimensions: [{ name: 'date' }], metrics: M, keepEmptyRows: true, limit: 1000 }, chF) });
      if (evQ) out.push({ tag: 'DE', purpose: 'Daily eventCount per ' + (allEv ? 'event name, every event recorded' : 'exact event name') + ' (same channel filter)', periods: ['cur'], scope: evScope, paginate: allEv || undefined, body: withF({ dateRanges: dr([P[0]]), dimensions: [{ name: 'date' }, { name: 'eventName' }], metrics: [{ name: 'eventCount' }, { name: 'sessions' }], limit: 10000 }, both) });
    }
    const two = P.filter((p) => p.id === 'cur' || p.id === 'cmp');
    spec.breakdowns.forEach((d) => {
      out.push({ tag: 'B:' + d, purpose: 'Sessions' + (spec.metrics.length ? ' and metrics' : '') + ' by ' + GA4_DIMS[d], periods: two.map((p) => p.id), scope: 'channel', paginate: true, body: withF({ dateRanges: dr(two), dimensions: [{ name: d }], metrics: M, orderBys: [{ metric: { metricName: spec.sort && spec.sort.dim === d && GA4_METRICS[spec.sort.by] ? spec.sort.by : 'sessions' }, desc: !(spec.sort && spec.sort.dim === d && spec.sort.dir === 'asc') }], limit: 10000 }, chF) });
      if (evQ) out.push({ tag: 'BE:' + d, purpose: 'eventCount by ' + GA4_DIMS[d] + ' and ' + (allEv ? 'event name (every event recorded)' : 'exact event name') + ' (events attributed to the session’s ' + GA4_DIMS[d].toLowerCase() + ')', periods: two.map((p) => p.id), scope: evScope, paginate: true, body: withF({ dateRanges: dr(two), dimensions: [{ name: d }, { name: 'eventName' }], metrics: [{ name: 'eventCount' }, { name: 'sessions' }], limit: 10000 }, both) });
    });
    return out;
  }
  /** Search Console requests, only for the sections that need them. */
  function planGSC(spec) {
    if (!spec.ids.gsc || !needsGsc(spec)) return [];
    const secs = spec.sections, F = spec.features || [], sc = spec.gscScope || { type: 'web' };
    const P = [{ id: 'cur', start: spec.cur.start, end: spec.cur.end }].concat(spec.cmp ? [{ id: 'cmp', start: spec.cmp.start, end: spec.cmp.end }] : []);
    // r7: the landing-page filter needs only the list of pages here; the selected page is queried on demand with an exact
    // page filter (gscScope.page) for its totals, daily rows and queries, so no date x page / query x page rows are planned.
    const pageFilter = F.includes('page_filter') && secs.some((x) => ['gsc_trend', 'gsc_efficiency', 'query_table'].includes(x));
    const want = {
      q: secs.some((x) => ['top_queries', 'query_movers', 'commercial_queries', 'weak_ctr_queries', 'brand_split', 'position_bands', 'query_table'].includes(x)),
      p: secs.some((x) => ['top_pages', 'weak_ctr_pages', 'page_checks', 'blog_pages'].includes(x)) || pageFilter,
      qp: secs.some((x) => ['commercial_queries', 'weak_ctr_queries'].includes(x)),
      dp: false,
    };
    // every Search Console query carries the same search type and the same country / page filters
    const groups = []; if (sc.country) groups.push({ dimension: 'country', operator: 'equals', expression: sc.country }); if (sc.page) groups.push({ dimension: 'page', operator: 'equals', expression: sc.page });
    const q = (tag, purpose, p, dims, rowLimit) => ({ tag, purpose, periods: [p.id], scope: 'gsc', dims, paginate: rowLimit >= 25000, body: Object.assign({ startDate: p.start, endDate: p.end, type: sc.type || 'web', rowLimit, dataState: 'final' }, dims.length ? { dimensions: dims } : {}, groups.length ? { dimensionFilterGroups: [{ groupType: 'and', filters: groups.map((g) => Object.assign({}, g)) }] } : {}) });
    const out = [];
    P.forEach((p) => {
      out.push(q('GT:' + p.id, 'Search Console totals (no dimension; includes anonymised queries)', p, [], 1));
      out.push(q('GD:' + p.id, 'Search Console clicks, impressions, CTR and position by day', p, ['date'], 1000));
      if (want.q) { const x = q('GQ:' + p.id, 'Search Console rows by query (anonymised queries are not listed)', p, ['query'], 25000); x.paginate = 'all'; out.push(x); }
      if (want.p) { const x = q('GP:' + p.id, 'Search Console rows by page', p, ['page'], 25000); x.paginate = 'all'; out.push(x); }
      if (spec.gscQuery) { const g = spec.gscQuery; const x = q('GX:' + p.id, 'Search Console rows by ' + g.dims.join(' + ') + (g.filters.length ? ' where ' + g.filters.map((f) => f.dim + ' ' + f.op + ' "' + f.expr + '"').join(' and ') : ''), p, g.dims, 25000); x.paginate = 'all'; if (g.filters.length) { const fl = g.filters.map((f) => ({ dimension: f.dim, operator: f.op, expression: f.expr })).concat(groups); x.body.dimensionFilterGroups = [{ groupType: 'and', filters: fl }]; } out.push(x); }
    });
    if (want.qp) { const x = q('GQP:cur', 'Search Console query × page (names the page for a query; per-page query tables)', P[0], ['query', 'page'], 25000); x.paginate = 'all'; out.push(x); }
    if (want.dp) { const x = q('GDP:cur', 'Search Console date × page (daily charts for one landing page)', P[0], ['date', 'page'], 25000); x.paginate = 'all'; out.push(x); }
    return out;
  }
  function plan(spec) { return applyFilters({ ga4: planGA4(spec), gsc: planGSC(spec), periods: periodsOf(spec), mappingVersion: MAPPING_VERSION }, spec.filters || []); }

  /* ---------- mapping raw responses (by header name) ---------- */
  /** GA4 runReport response -> rows of {d: {dimension: value}, m: {metric: number}}. */
  function mapGA4(resp) {
    const r = resp || {}; const dh = (r.dimensionHeaders || []).map((h) => h.name), mh = (r.metricHeaders || []).map((h) => h.name);
    const rows = (r.rows || []).map((row) => { const d = {}, m = {}; dh.forEach((n, i) => (d[n] = row.dimensionValues && row.dimensionValues[i] ? row.dimensionValues[i].value : null)); mh.forEach((n, i) => (m[n] = row.metricValues && row.metricValues[i] ? num(row.metricValues[i].value) : null)); return { d, m }; });
    const md = r.metadata || {};
    return { rows, dims: dh, metrics: mh, rowCount: num(r.rowCount) != null ? num(r.rowCount) : rows.length, quality: { thresholded: !!md.subjectToThresholding, otherRow: !!md.dataLossFromOtherRow, sampled: !!(md.samplingMetadatas && md.samplingMetadatas.length) }, timeZone: md.timeZone || null, currency: md.currencyCode || null };
  }
  /** Search Console searchAnalytics response -> rows keyed by the requested dimension names. */
  function mapGSC(resp, dims) {
    const rows = ((resp && resp.rows) || []).map((r) => { const o = { clicks: num(r.clicks), impressions: num(r.impressions), ctr: num(r.ctr), position: num(r.position) }; (dims || []).forEach((d, i) => (o[d] = r.keys ? r.keys[i] : null)); return o; });
    return { rows, aggregation: resp && resp.responseAggregationType };
  }
  const iso8 = (d) => (d && /^\d{8}$/.test(d) ? d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8) : d);

  /* ---------- completeness (r7) ----------
     Two different limits are reported separately and never merged into one "complete" flag:
     app  - did Dashboard OS retrieve every row the Search Console API offered (pagination finished, no row cap, no page
            error)? appComplete true only says that; it does not mean Search Console's data is exhaustive.
     gsc  - Search Console's own reporting limits, which always apply to row data (anonymised queries are never listed,
            the API returns the top rows only, so rows need not add up to the no-dimension totals). */
  const GSC_LIMITS = 'Search Console never lists anonymised (rare) queries and returns only its top rows for a request (up to 50,000 rows per day per search type), so row-level data can add up to less than the totals.';
  function tableMeta(x, n, rowLimit) {
    const capped = !!x.capped || (x.complete == null && n >= (rowLimit || 25000) * (1 + (x.pages || []).length));
    const appComplete = x.complete !== false && !capped && !x.pageError;
    const appLimit = x.pageError ? 'a later page of rows failed (' + String(x.pageError).slice(0, 160) + '), so rows after ' + n + ' are missing' : capped ? 'the application row limit was reached at ' + n + ' rows; Search Console has more rows' : x.complete === false ? 'Search Console offered more rows than were retrieved' : null;
    return { complete: appComplete, appComplete, appLimit, cut: !appComplete, gscLimits: GSC_LIMITS, pages: 1 + (x.pages || []).length };
  }
  /** One label for a table's completeness, used in reports and exports. kind: complete | partial | empty | failed. */
  function completeness(t) {
    if (!t) return { kind: 'failed', label: 'Not retrieved.' };
    if (t.error) return { kind: 'failed', label: 'Failed: ' + t.error };
    const n = t.rowsTotal != null ? t.rowsTotal : (t.rows || []).length;
    if (t.appComplete === false || t.trimmed || t.chunkMismatch || t.chunkMissing) return { kind: 'partial', label: 'Incomplete: ' + (t.chunkMismatch ? 'the data changed between transfer chunks; reload the report' : t.chunkMissing ? 'not every transfer chunk arrived' : t.appLimit || 'rows were cut') + '. ' + n.toLocaleString('en-US') + ' rows retrieved.' };
    if (!n) return { kind: 'empty', label: 'No rows for these settings.' };
    return { kind: 'complete', label: 'All ' + n.toLocaleString('en-US') + ' rows the Search Console API returned were retrieved (no application limit). ' + GSC_LIMITS };
  }

  /* ---------- canonical dataset ---------- */
  const F = (v, st, src, note) => ({ v: v == null ? null : v, st, src, note: note || undefined });
  /** results: { tag: { ok: true, resp, pages?: [resp...] } | { ok: false, error } } -> canonical dataset. */
  function assemble(spec, P, results, meta) {
    meta = meta || {};
    const per = P.periods; let events = spec.events.map((e) => e.name);
    // r16: with "all recorded events" the event list comes from the E query rows (current period first, by count)
    if (spec.eventMode === 'all') {
      const cnt = {}; P.ga4.filter((q) => /^E\d+$/.test(q.tag)).forEach((q) => { const x = results[q.tag]; if (!x || !x.ok) return; const m = mapGA4(x.resp); (x.pages || []).forEach((pg) => { m.rows = m.rows.concat(mapGA4(pg).rows); }); m.rows.forEach((r) => { const n = r.d.eventName; if (!n) return; const k = r.d.dateRange === 'cur' || (r.d.dateRange == null && q.periods[0] === 'cur') ? 1 : 0; cnt[n] = cnt[n] || [0, 0]; cnt[n][1 - k] += r.m.eventCount || 0; }); });
      events = Object.keys(cnt).sort((a, b) => cnt[b][0] - cnt[a][0] || cnt[b][1] - cnt[a][1] || (a < b ? -1 : 1));
    }
    const ds = { v: MAPPING_VERSION, rid: meta.rid || null, fetchedAt: meta.fetchedAt || new Date().toISOString(), site: spec.site, periods: per, channels: spec.channels.slice(), events: events.slice(), eventMode: spec.eventMode || (events.length ? 'named' : 'none'), metrics: spec.metrics.slice(), rateBasis: spec.rateBasis, ga4: null, gsc: null };
    const R = (tag) => results[tag] || { ok: false, error: 'not run' };
    const allRows = (x) => { const m = mapGA4(x.resp); (x.pages || []).forEach((pg) => { m.rows = m.rows.concat(mapGA4(pg).rows); }); return m; };
    if (P.ga4.length) {
      const G = { property: spec.ids.ga4, status: 'ok', errors: [], quality: { thresholded: false, otherRow: false, sampled: false }, timeZone: meta.timeZone || null, currency: null, filter: spec.channels.length ? 'sessionDefaultChannelGroup = ' + spec.channels.join(' or ') : 'none (all traffic)', liveDays: null, totals: {}, allChannelEvents: {}, daily: null, breakdowns: {} };
      const mapped = {};
      P.ga4.forEach((q) => { const x = R(q.tag); if (!x.ok) { G.errors.push({ tag: q.tag, purpose: q.purpose, error: String(x.error || 'failed') }); return; } const m = allRows(x); mapped[q.tag] = m; Object.keys(m.quality).forEach((k) => { if (m.quality[k]) G.quality[k] = true; }); if (m.timeZone && !G.timeZone) G.timeZone = m.timeZone; if (m.currency) G.currency = m.currency; });
      if (mapped.L) G.liveDays = mapped.L.rows.filter((r) => (r.m.eventCount || 0) > 0).map((r) => iso8(r.d.date)).sort();
      const hasData = (p) => (G.liveDays ? G.liveDays.some((d) => d >= p.start && d <= p.end) : null);
      const tq = P.ga4.filter((q) => /^T\d+$/.test(q.tag)), eq = P.ga4.filter((q) => /^E\d+$/.test(q.tag));
      per.forEach((p) => {
        const t = tq.find((q) => q.periods.includes(p.id)), e = eq.find((q) => q.periods.includes(p.id));
        const o = { sessions: null, metrics: {}, events: {}, eventSessions: {} };
        const tm = t && mapped[t.tag];
        const live = hasData(p);
        if (!tm) { const err = (G.errors.find((x) => t && x.tag === t.tag) || {}).error || 'not run'; o.sessions = F(null, 'error', t && t.tag, err); spec.metrics.forEach((k) => (o.metrics[k] = F(null, 'error', t && t.tag, err))); }
        else {
          const row = tm.rows.find((r) => (r.d.dateRange == null ? t.periods.length === 1 : r.d.dateRange === p.id));
          const st = row ? 'ok' : live === false ? 'no_data' : 'zero';
          o.sessions = F(row ? row.m.sessions : st === 'zero' ? 0 : null, st, t.tag);
          spec.metrics.forEach((k) => (o.metrics[k] = F(row ? row.m[k] : st === 'zero' && GA4_METRICS[k].additive ? 0 : null, row ? 'ok' : st, t.tag)));
        }
        events.forEach((n) => {
          const em = e && mapped[e.tag];
          if (!em) { const err = (G.errors.find((x) => e && x.tag === e.tag) || {}).error || 'not run'; o.events[n] = F(null, 'error', e && e.tag, err); o.eventSessions[n] = F(null, 'error', e && e.tag, err); return; }
          const row = em.rows.find((r) => r.d.eventName === n && (r.d.dateRange == null ? e.periods.length === 1 : r.d.dateRange === p.id));
          const st = row ? 'ok' : live === false ? 'no_data' : 'zero';
          o.events[n] = F(row ? row.m.eventCount : st === 'zero' ? 0 : null, st, e.tag);
          o.eventSessions[n] = F(row ? row.m.sessions : st === 'zero' ? 0 : null, st, e.tag);
        });
        G.totals[p.id] = o;
      });
      events.forEach((n) => { const a = mapped.A; if (!a) { G.allChannelEvents[n] = F(null, 'error', 'A', (G.errors.find((x) => x.tag === 'A') || {}).error); return; } const row = a.rows.find((r) => r.d.eventName === n); G.allChannelEvents[n] = F(row ? row.m.eventCount : 0, row ? 'ok' : 'zero', 'A'); });
      if (spec.daily) {
        const dm = mapped.D, de = mapped.DE; const cur = per[0];
        if (!dm) G.daily = { status: 'error', error: (G.errors.find((x) => x.tag === 'D') || {}).error || 'not run', rows: [] };
        else {
          const live = new Set(G.liveDays || []);
          const rows = days(cur.start, cur.end).map((day) => {
            const r = dm.rows.find((x) => iso8(x.d.date) === day);
            const o = { date: day, status: r && (G.liveDays == null || live.has(day) || (r.m.sessions || 0) > 0) ? 'ok' : G.liveDays && !live.has(day) ? 'no_data' : r ? 'ok' : 'zero', sessions: null, metrics: {}, events: {}, eventSessions: {} };
            if (o.status !== 'no_data') { o.sessions = r ? r.m.sessions || 0 : 0; spec.metrics.forEach((k) => (o.metrics[k] = r ? r.m[k] : null)); }
            events.forEach((n) => {
              if (o.status === 'no_data') { o.events[n] = null; o.eventSessions[n] = null; return; }
              if (!de) { o.events[n] = null; o.eventSessions[n] = null; return; }
              const er = de.rows.find((x) => iso8(x.d.date) === day && x.d.eventName === n); o.events[n] = er ? er.m.eventCount || 0 : 0; o.eventSessions[n] = er ? er.m.sessions || 0 : 0;
            });
            return o;
          });
          G.daily = { status: events.length && !de ? 'partial' : 'ok', error: events.length && !de ? (G.errors.find((x) => x.tag === 'DE') || {}).error || 'not run' : null, rows };
        }
      }
      spec.breakdowns.forEach((d) => {
        const bm = mapped['B:' + d], be = mapped['BE:' + d];
        if (!bm) { G.breakdowns[d] = { status: 'error', error: (G.errors.find((x) => x.tag === 'B:' + d) || {}).error || 'not run', rows: [] }; return; }
        const two = per.filter((p) => p.id === 'cur' || p.id === 'cmp'); const multi = two.length > 1; const T = {};
        const blank = () => ({ sessions: 0, metrics: {}, events: events.reduce((o, n) => ((o[n] = 0), o), {}), eventSessions: events.reduce((o, n) => ((o[n] = 0), o), {}), seen: false });
        const get = (k) => (T[k] = T[k] || { key: k, cur: blank(), cmp: multi ? blank() : null });
        bm.rows.forEach((r) => { const pid = multi ? r.d.dateRange : 'cur'; const o = get(r.d[d])[pid]; if (!o) return; o.sessions = r.m.sessions || 0; spec.metrics.forEach((k) => (o.metrics[k] = r.m[k])); o.seen = true; });
        if (be) be.rows.forEach((r) => { const pid = multi ? r.d.dateRange : 'cur'; const o = get(r.d[d])[pid]; if (!o || !(r.d.eventName in o.events)) return; o.events[r.d.eventName] += r.m.eventCount || 0; o.eventSessions[r.d.eventName] += r.m.sessions || 0; });
        const allIn = !(bm.rowCount > bm.rows.length);
        const rows = Object.values(T).map((x) => { ['cur', 'cmp'].forEach((k) => { if (x[k] && !x[k].seen) x[k].sessions = allIn ? 0 : null; if (x[k]) delete x[k].seen; }); return x; });
        G.breakdowns[d] = { status: events.length && !be ? 'partial' : 'ok', error: events.length && !be ? (G.errors.find((x) => x.tag === 'BE:' + d) || {}).error : null, rows, rowCount: bm.rowCount, cut: bm.rowCount > bm.rows.length };
      });
      const core = G.totals.cur && G.totals.cur.sessions;
      G.status = !core || core.st === 'error' ? 'error' : G.errors.length ? 'partial' : 'ok';
      ds.ga4 = G;
    }
    if (P.gsc.length) {
      const S = { site: spec.ids.gsc, status: 'ok', errors: [], timeZone: GSC_TZ, totals: {}, daily: {}, tables: { query: {}, page: {}, queryPage: {}, datePage: {}, custom: {} }, lastDay: null, scope: spec.gscScope || { type: 'web' } };
      P.gsc.forEach((q) => {
        const x = R(q.tag); const pid = q.periods[0];
        if (!x.ok) { S.errors.push({ tag: q.tag, purpose: q.purpose, error: String(x.error || 'failed') }); return; }
        let m = mapGSC(x.resp, q.dims || []); (x.pages || []).forEach((pg) => { m.rows = m.rows.concat(mapGSC(pg, q.dims || []).rows); });
        const kind = q.tag.split(':')[0];
        if (kind === 'GT') { const r = m.rows[0]; S.totals[pid] = r ? { clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position, st: 'ok', src: q.tag } : { clicks: 0, impressions: 0, ctr: null, position: null, st: 'zero', src: q.tag }; }
        else if (kind === 'GD') { S.daily[pid] = m.rows.map((r) => ({ date: r.date, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position })).sort((a, b) => (a.date < b.date ? -1 : 1)); if (pid === 'cur') S.lastDay = S.daily.cur.length ? S.daily.cur[S.daily.cur.length - 1].date : null; }
        else if (kind === 'GQ' || kind === 'GP' || kind === 'GQP' || kind === 'GDP' || kind === 'GX') {
          const tk = { GQ: 'query', GP: 'page', GQP: 'queryPage', GDP: 'datePage', GX: 'custom' }[kind];
          S.tables[tk][pid] = Object.assign(tableMeta(x, m.rows.length, q.body.rowLimit), { rows: m.rows }, kind === 'GX' ? { dims: q.dims.slice() } : {});
        }
      });
      S.status = !S.totals.cur ? 'error' : S.errors.length ? 'partial' : 'ok';
      ds.gsc = S;
    }
    // r8: filters are described in the dataset; a filtered result with no rows is flagged, not passed off as a zero
    const FL = spec.filters || [];
    ds.filters = FL.map((f) => ({ dim: f.dim, op: f.op, value: f.value }));
    if (FL.length) {
      if (ds.ga4) { ds.ga4.filter = [ds.ga4.filter, describeFilters(FL, 'ga4')].filter(Boolean).join('; '); const c = ds.ga4.totals && ds.ga4.totals.cur; if (c && c.sessions && c.sessions.st === 'zero' && (ds.ga4.liveDays || []).length) ds.ga4.quality.filterNoMatch = true; }
      if (ds.gsc) { ds.gsc.filterNote = describeFilters(FL, 'gsc'); const t = ds.gsc.totals && ds.gsc.totals.cur; if (t && t.st === 'zero') ds.gsc.filterNoMatch = true; }
    }
    return ds;
  }

  /* ---------- executed vs requested ---------- */
  /** Checks every planned (and executed) query against the spec: dates, channel filter, event names, dimensions. */
  function checkPlan(spec, P) {
    const issues = []; const per = P.periods; const allowed = new Set(per.map((p) => p.id));
    const span = { start: per.reduce((a, p) => (p.start < a ? p.start : a), per[0].start), end: per.reduce((a, p) => (p.end > a ? p.end : a), per[0].end) };
    const evs = spec.events.map((e) => e.name).slice().sort().join('|'); const chs = spec.channels.slice().sort().join('|');
    const filt = (f, out) => { if (!f) return out; if (f.andGroup) f.andGroup.expressions.forEach((x) => filt(x, out)); else if (f.filter) out.push(f.filter); return out; };
    P.ga4.forEach((q) => {
      const b = q.body; const flist = filt(b.dimensionFilter, []);
      (b.dateRanges || []).forEach((r) => { const okId = r.name ? allowed.has(r.name) && per.find((p) => p.id === r.name).start === r.startDate && per.find((p) => p.id === r.name).end === r.endDate : q.tag === 'L' && r.startDate === span.start && r.endDate === span.end; if (!okId) issues.push(q.tag + ': date range ' + r.startDate + '..' + r.endDate + ' is not a requested period.'); });
      const ch = flist.filter((f) => f.fieldName === 'sessionDefaultChannelGroup'); const ev = flist.filter((f) => f.fieldName === 'eventName');
      const chVals = ch.length ? (ch[0].stringFilter ? [ch[0].stringFilter.value] : ch[0].inListFilter.values).slice().sort().join('|') : '';
      if (q.scope === 'channel' || q.scope === 'channel+event' || q.scope === 'channel+allevents') { if (chVals !== chs) issues.push(q.tag + ': channel filter "' + chVals + '" differs from the request "' + chs + '".'); }
      else if (ch.length) issues.push(q.tag + ': unexpected channel filter.');
      const evVals = ev.length ? ev[0].inListFilter.values.slice().sort().join('|') : '';
      if (q.scope === 'channel+event' || q.scope === 'event') { if (spec.eventMode !== 'named') issues.push(q.tag + ': an event-name query was planned but the request is "' + EVENT_LBL[spec.eventMode] + '".'); if (evVals !== evs) issues.push(q.tag + ': event filter differs from the requested events.'); if (ev.length && ev[0].inListFilter.caseSensitive !== true) issues.push(q.tag + ': event names must match case-sensitively.'); }
      else if (q.scope === 'channel+allevents') { if (spec.eventMode !== 'all') issues.push(q.tag + ': an all-events query was planned but the request is "' + EVENT_LBL[spec.eventMode] + '".'); if (ev.length) issues.push(q.tag + ': all recorded events must not be filtered by event name.'); if (!(b.dimensions || []).some((d) => d.name === 'eventName')) issues.push(q.tag + ': all recorded events need the eventName dimension.'); }
      else if (ev.length) issues.push(q.tag + ': sessions must not be filtered by event name.');
      if (/^T\d+$/.test(q.tag) && (b.dimensions || []).length) issues.push(q.tag + ': period totals must have no dimensions.');
      (b.dimensions || []).forEach((d) => { if (!['date', 'eventName', 'dateRange'].includes(d.name) && !spec.breakdowns.includes(d.name)) issues.push(q.tag + ': dimension ' + d.name + ' was not requested.'); });
      (b.metrics || []).forEach((m) => { if (!['sessions', 'eventCount'].includes(m.name) && !spec.metrics.includes(m.name)) issues.push(q.tag + ': metric ' + m.name + ' was not requested.'); });
    });
    const sc = spec.gscScope || { type: 'web' };
    P.gsc.forEach((q) => {
      const p = per.find((x) => x.id === q.periods[0]); if (!p || p.start !== q.body.startDate || p.end !== q.body.endDate) issues.push(q.tag + ': Search Console dates differ from the requested period.');
      if ((q.body.type || 'web') !== (sc.type || 'web')) issues.push(q.tag + ': search type ' + q.body.type + ' differs from the request (' + (sc.type || 'web') + ').');
      const fl = ((q.body.dimensionFilterGroups || [])[0] || { filters: [] }).filters;
      const has = (d, v) => fl.some((f) => f.dimension === d && f.operator === 'equals' && f.expression === v);
      if (sc.country && !has('country', sc.country)) issues.push(q.tag + ': the country filter ' + sc.country + ' is missing.');
      if (sc.page && !has('page', sc.page)) issues.push(q.tag + ': the landing page filter is missing.');
      if (!sc.country && fl.some((f) => f.dimension === 'country')) issues.push(q.tag + ': unexpected country filter.');
      if (!sc.page && fl.some((f) => f.dimension === 'page' && f.operator === 'equals')) issues.push(q.tag + ': unexpected landing page filter.');
    });
    // r8: every scoped query carries each filter; the data-availability query (scope none) carries none
    const FL = spec.filters || [];
    P.ga4.forEach((q) => {
      const body = JSON.stringify(q.body.dimensionFilter || {});
      if (q.scope === 'none') { if (/"fieldName":"(?:deviceCategory|landingPage)"/.test(body)) issues.push(q.tag + ': the data-availability query must not be filtered.'); return; }
      FL.forEach((f) => { if (!body.includes(JSON.stringify(ga4Expr(f)))) issues.push(q.tag + ': filter ' + describeFilters([f], 'ga4') + ' is missing.'); });
      if (!FL.length && /"fieldName":"(?:deviceCategory|landingPage)"/.test(body)) issues.push(q.tag + ': unexpected device or landing-page filter.');
    });
    P.gsc.forEach((q) => { const body = JSON.stringify(q.body.dimensionFilterGroups || []); FL.forEach((f) => { if (!body.includes(JSON.stringify(gscFilter(f)))) issues.push(q.tag + ': filter ' + describeFilters([f], 'gsc') + ' is missing.'); }); });
    return issues.concat(planCoverage(spec, P));
  }
  /** r16: the plan contains every item the spec asks for, and no query kind it does not (missing and extra). */
  function planCoverage(spec, P) {
    const out = []; if (!spec.ids || !spec.ids.ga4 || !needsGa4(spec)) { if (P.ga4.length) out.push('GA4 queries were planned but GA4 is not part of the request.'); return out; }
    const tags = P.ga4.map((q) => q.tag); const has = (re) => tags.some((t) => re.test(t));
    const per = P.periods.map((p) => p.id);
    per.forEach((id) => { if (!P.ga4.some((q) => /^T\d+$/.test(q.tag) && q.periods.includes(id))) out.push('Missing: sessions query for period ' + id + '.'); });
    P.ga4.filter((q) => /^T\d+$/.test(q.tag)).forEach((q) => { const got = (q.body.metrics || []).map((m) => m.name); spec.metrics.forEach((m) => { if (!got.includes(m)) out.push('Missing: metric ' + m + ' in ' + q.tag + '.'); }); });
    const evQ = P.ga4.filter((q) => /^E\d+$/.test(q.tag));
    if (spec.eventMode === 'none') { if (P.ga4.some((q) => /^(?:E\d+|DE|A|BE:)/.test(q.tag))) out.push('Extra: event queries were planned but the request has no event breakdown.'); }
    else per.forEach((id) => { if (!evQ.some((q) => q.periods.includes(id))) out.push('Missing: ' + EVENT_LBL[spec.eventMode] + ' query for period ' + id + '.'); });
    if (spec.daily && !has(/^D$/)) out.push('Missing: daily query.');
    if (!spec.daily && has(/^DE?$/)) out.push('Extra: a daily query was planned but not requested.');
    if (spec.daily && spec.eventMode !== 'none' && !has(/^DE$/)) out.push('Missing: daily event query.');
    spec.breakdowns.forEach((d) => { if (!tags.includes('B:' + d)) out.push('Missing: breakdown by ' + d + '.'); if (spec.eventMode !== 'none' && !tags.includes('BE:' + d)) out.push('Missing: event breakdown by ' + d + '.'); });
    tags.filter((t) => /^BE?:/.test(t)).forEach((t) => { if (!spec.breakdowns.includes(t.split(':')[1])) out.push('Extra: ' + t + ' was not requested.'); });
    return out;
  }

  const EVENT_LBL = { none: 'no event breakdown', named: 'named events', all: 'all recorded events' };
  /** r16: the events a dataset reports - the named ones, or every event the all-events query returned. */
  const evList = (spec, ds) => (spec.eventMode === 'all' ? ((ds && ds.events) || []).map((name) => ({ name, requested_as: name })) : spec.events);
  /* ---------- report validation ---------- */
  /** shown: [{key, value, where, path?}] - every figure the report displays, registered by the renderer.
   *  sections: section ids the renderer produced. Returns {status: pass|partial|blocked, checks}. */
  function validateReport(spec, ds, shown, sections, P, deliv) {
    deliv = deliv || {};
    const checks = []; const add = (id, level, ok, msg) => checks.push({ id, level, ok: !!ok, msg });
    const planIssues = P ? checkPlan(spec, P) : [];
    add('executed_matches_request', 'error', !planIssues.length, planIssues.length ? planIssues.join(' ') : 'Every executed query uses the requested property, periods, channel filter and exact event names.');
    const G = ds.ga4;
    if (G) {
      const cur = G.totals.cur || {};
      const missEv = spec.events.filter((e) => !cur.events || !cur.events[e.name]);
      add('events_separate', 'error', !missEv.length, missEv.length ? 'No separate figure for: ' + missEv.map((e) => e.name).join(', ') : 'Each requested event has its own figure (' + (spec.events.map((e) => e.name).join(', ') || 'none requested') + ').');
      // r16: the events shown are exactly the confirmed event choice (missing and extra)
      const mode = spec.eventMode || 'none'; const wantEv = mode === 'all' ? (ds.events || []) : spec.events.map((e) => e.name);
      const shownEv = uniq(shown.map((x) => (x.key.match(/^event:([^@]+)@/) || [])[1]).filter(Boolean));
      const evMiss = wantEv.filter((n) => !shownEv.includes(n)), evExtra = shownEv.filter((n) => !wantEv.includes(n));
      add('events_match_request', 'error', !evMiss.length && !evExtra.length, (evMiss.length ? 'Requested but not shown: ' + evMiss.join(', ') + '. ' : '') + (evExtra.length ? 'Shown but not requested: ' + evExtra.join(', ') + '.' : '') || (mode === 'none' ? 'No event breakdown was requested and none is shown.' : mode === 'all' ? 'All ' + wantEv.length + ' recorded event' + (wantEv.length === 1 ? '' : 's') + ' in scope are shown' + (wantEv.length ? '' : ' (the property recorded none in this scope)') + '.' : 'Exactly the named events are shown (' + wantEv.join(', ') + ').'));
      const keyShown = shown.filter((s) => /keyEvents/.test(s.key));
      add('no_substitution', 'error', !keyShown.length || spec.metrics.includes('keyEvents'), keyShown.length && !spec.metrics.includes('keyEvents') ? 'Key events are shown but were not requested.' : 'No metric was substituted (key events appear only when requested).');
      // daily reconciliation
      if (G.daily && G.daily.rows && G.daily.rows.length && G.daily.status !== 'error') {
        const okDays = G.daily.rows.filter((r) => r.status !== 'no_data');
        const allDays = okDays.length === G.daily.rows.length;
        evList(spec, ds).forEach((e) => {
          const tot = cur.events[e.name]; const sum = okDays.reduce((a, r) => a + (r.events[e.name] || 0), 0);
          if (!tot || tot.v == null || G.daily.status === 'partial') return;
          const same = sum === tot.v; add('daily_events_' + e.name, G.quality.thresholded || !allDays ? 'warn' : 'error', same, same ? e.name + ': daily counts add up to the period total (' + tot.v + ').' : e.name + ': daily counts add up to ' + sum + ' but the period total is ' + tot.v + (G.quality.thresholded ? ' (GA4 applied thresholding).' : '.'));
        });
        if (cur.sessions && cur.sessions.v != null) {
          const sum = okDays.reduce((a, r) => a + (r.sessions || 0), 0); const diff = sum - cur.sessions.v; const tol = Math.max(5, cur.sessions.v * 0.03);
          add('daily_sessions', diff >= -tol && diff <= tol ? 'info' : 'warn', diff >= -tol && diff <= tol, 'Daily sessions add up to ' + sum + '; the period-total query returns ' + cur.sessions.v + (diff ? ' (difference ' + (diff > 0 ? '+' : '') + diff + ')' : '') + '. GA4 estimates sessions as unique session IDs, so each day is a separate estimate and the days need not add up to the period estimate; the cause of this particular difference has not been verified. The report uses the period-total query wherever a period figure is shown.');
        }
      }
      ['cur', 'cmp'].forEach((pid) => { const o = G.totals[pid]; if (!o) return; const bad = []; if (o.sessions && o.sessions.st === 'error') bad.push('sessions'); Object.keys(o.events).forEach((n) => { if (o.events[n].st === 'error') bad.push(n); }); if (bad.length) add('source_errors_' + pid, 'warn', false, (pid === 'cur' ? 'Current' : 'Comparison') + ' period: GA4 failed for ' + bad.join(', ') + '; shown as unavailable.'); });
    }
    // repeated figures agree, and agree with the dataset
    const byKey = {}; shown.forEach((s) => { (byKey[s.key] = byKey[s.key] || []).push(s); });
    const disagree = Object.keys(byKey).filter((k) => uniq(byKey[k].map((s) => (s.value == null ? 'null' : typeof s.value === 'number' ? s.value.toFixed(6) : String(s.value)))).length > 1);
    add('repeated_figures_agree', 'error', !disagree.length, disagree.length ? 'Different values for the same figure: ' + disagree.map((k) => k + ' (' + byKey[k].map((s) => s.where + '=' + s.value).join(', ') + ')').join('; ') : 'Figures repeated across sections agree (' + Object.keys(byKey).filter((k) => byKey[k].length > 1).length + ' repeated figures checked).');
    const wrong = []; shown.forEach((s) => { if (!s.path) return; const f = factAt(ds, s.path); const v = f && typeof f === 'object' && 'v' in f ? f.v : f; if (v === undefined) return; if (!(v == null && s.value == null) && !(typeof v === 'number' && typeof s.value === 'number' && Math.abs(v - s.value) < 1e-9)) wrong.push(s.where + ' ' + s.key + ' shows ' + s.value + ', data has ' + v); });
    add('figures_match_data', 'error', !wrong.length, wrong.length ? wrong.slice(0, 6).join('; ') : 'Every registered figure matches the canonical dataset.');
    const badPct = []; shown.filter((s) => s.pct).forEach((s) => { const re = pct(s.pct.n, s.pct.d); const v = s.pct.value; if (!((re.value == null && v == null && re.na === !!s.pct.na) || (re.value != null && v != null && Math.abs(re.value - v) < 1e-9))) badPct.push(s.where + ' ' + s.key); });
    add('percentages', 'error', !badPct.length, badPct.length ? 'Percentages not equal to numerator ÷ denominator × 100: ' + badPct.join(', ') : 'Percentages use the intended numerator and denominator (' + shown.filter((s) => s.pct).length + ' checked).');
    const fakeZero = shown.filter((s) => s.path && (() => { const f = factAt(ds, s.path); return f && typeof f === 'object' && (f.st === 'error' || f.st === 'no_data') && s.value != null; })());
    add('missing_flagged', 'error', !fakeZero.length, fakeZero.length ? 'Unavailable data shown as a number: ' + fakeZero.map((s) => s.key).join(', ') : 'Missing or failed data is shown as unavailable, not as zero.');
    const allowed = new Set(['request', 'scope', 'availability', 'summary', 'kpis', 'targets', 'trend', 'daily', 'validation', 'diagnostics', 'narrative', 'controls'].concat(spec.breakdowns.map((d) => 'bd:' + d)).concat(spec.sections));
    const extra = (sections || []).filter((x) => !allowed.has(x));
    add('no_unrequested_sections', 'error', !extra.length, extra.length ? 'Sections not requested: ' + extra.join(', ') : 'Only requested sections are included.');
    const curSt = G && G.totals.cur && G.totals.cur.sessions ? G.totals.cur.sessions.st : null; const coreOk = !G || ['ok', 'zero', 'no_data'].includes(curSt);
    add('core_available', 'warn', coreOk && curSt !== 'no_data', curSt === 'no_data' ? 'GA4 has no data at all for the current period (no records, not a measured zero and not a failure).' : coreOk ? 'Core GA4 figures are available.' : 'Core GA4 figures (sessions for the current period) are unavailable.');
    // r14: every requested metric is shown, and nothing else
    const shownM = uniq(shown.map((x) => (x.key.match(/^metric:([^@]+)@/) || [])[1]).filter(Boolean)), shownG = uniq(shown.map((x) => (x.key.match(/^gsc:([^@]+)@/) || [])[1]).filter(Boolean));
    const extraM = shownM.filter((m) => !spec.metrics.includes(m)).concat(shownG.filter((m) => !gscWanted(spec, m)).map((m) => 'Search Console ' + m));
    const missM = (G ? spec.metrics.filter((m) => !shownM.includes(m)) : []).concat(ds.gsc && ds.gsc.totals && ds.gsc.totals.cur ? (spec.gscMetrics || []).filter((m) => !shownG.includes(m)).map((m) => 'Search Console ' + m) : []);
    add('metrics_match_request', 'error', !extraM.length && !missM.length, (extraM.length ? 'Shown but not requested: ' + extraM.join(', ') + '. ' : '') + (missM.length ? 'Requested but not shown: ' + missM.join(', ') + '.' : '') || 'The report shows exactly the requested metrics (' + (spec.metrics.concat((spec.gscMetrics || []).map((m) => 'Search Console ' + m)).join(', ') || 'sessions and events only') + ').');
    // requirement completeness (r6): every requested section and feature, and why anything is missing
    const made = new Set(sections || []); const reqd = spec.sections.filter((x) => !(x === 'page_checks' && deliv.skipPageChecks));
    const missSec = reqd.filter((x) => !made.has(x));
    const noData = (deliv.noData || []).filter((x) => made.has(x.sec)), apiErr = (deliv.apiErrors || []).slice();
    add('requested_sections_present', 'warn', !missSec.length, missSec.length ? 'Missing requested sections: ' + missSec.map((x) => SECTIONS[x] || x).join(', ') + '.' : 'Every requested section is included (' + reqd.length + ').');
    if (noData.length) add('requested_sections_data', 'warn', false, 'Included but with no data for the selected filters: ' + noData.map((x) => (SECTIONS[x.sec] || x.sec) + (x.why ? ' (' + x.why + ')' : '')).join('; ') + '.');
    if (apiErr.length) add('api_errors', 'warn', false, 'API errors: ' + apiErr.join('; ') + '.');
    // r7: per-section data state (complete / partial / empty / failed). Partial or failed data never passes.
    const states = deliv.states || {}; const sk = Object.keys(states).filter((x) => made.has(x) || reqd.includes(x));
    if (sk.length) {
      const by = (k) => sk.filter((x) => states[x].kind === k);
      const part = by('partial'), failed = by('failed'), empty = by('empty');
      const nm = (x) => (SECTIONS[x] || x) + (states[x].why ? ' (' + states[x].why + ')' : '');
      add('requested_data_complete', 'warn', !part.length && !failed.length, (part.length || failed.length ? (part.length ? 'Partial data: ' + part.map(nm).join('; ') + '. ' : '') + (failed.length ? 'Failed: ' + failed.map(nm).join('; ') + '. ' : '') : 'Data for every requested section was retrieved completely (within Search Console’s own reporting limits). ') + (empty.length ? 'Empty for these settings: ' + empty.map((x) => SECTIONS[x] || x).join(', ') + '.' : ''));
    }
    const feats = spec.features || []; const fstat = deliv.features || {};
    const missF = feats.filter((f) => !fstat[f] || fstat[f].status === 'missing');
    const limF = feats.filter((f) => fstat[f] && fstat[f].status === 'limited');
    if (feats.length) add('requested_features', 'warn', !missF.length, (missF.length ? 'Missing requested functionality: ' + missF.map((f) => FEATURES[f] + (fstat[f] && fstat[f].note ? ' (' + fstat[f].note + ')' : '')).join('; ') + '. ' : 'Every requested feature is available. ') + (limF.length ? 'Limited: ' + limF.map((f) => FEATURES[f] + ' (' + fstat[f].note + ')').join('; ') + '.' : ''));
    const errs = checks.filter((c) => !c.ok && c.level === 'error');
    const partial = (G && G.status !== 'ok') || (ds.gsc && ds.gsc.status !== 'ok') || checks.some((c) => !c.ok && c.level === 'warn');
    return { status: errs.length ? 'blocked' : !coreOk ? 'blocked' : partial ? 'partial' : 'pass', checks };
  }
  /** Read a value from the dataset by a path like "ga4.totals.cur.events.add_to_cart". */
  function factAt(ds, path) { return String(path).split('.').reduce((o, k) => (o == null ? undefined : o[k]), ds); }

  /* ---------- narrative guard ---------- */
  const MONTHS_RE = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  /** Every number in an AI narrative must be one of the report's figures (any display rounding). Causal claims
   *  without hedging are removed. Returns {ok, text, bad, removed}. */
  function checkNarrative(text, allowedValues) {
    const factsIn = (allowedValues || []).filter((v) => v && typeof v === 'object' && typeof v.value === 'number');
    if (factsIn.length) return checkNarrativeFacts(text, factsIn);
    const vals = (allowedValues || []).filter((v) => typeof v === 'number' && isFinite(v));
    const sentences = String(text || '').split(/(?<=[.!?])\s+/).filter((x) => x.trim());
    const bad = [], removed = [], keep = [];
    const CAUSAL = /\b(caused|causes|because of|due to|led to|leads to|resulted in|drove|driven by|as a result of|thanks to)\b/i;
    const HEDGE = /\b(may|might|could|possibly|likely|suggests?|appears?|consistent with|hypothesis|one explanation|not proven|to confirm|check whether)\b/i;
    sentences.forEach((sen) => {
      if (CAUSAL.test(sen) && !HEDGE.test(sen)) { removed.push(sen); return; }
      const stripped = sen.replace(new RegExp('\\b' + MONTHS_RE + '\\.?\\s+\\d{1,2}(?:\\s*[–-]\\s*\\d{1,2})?(?:,?\\s+\\d{4})?', 'gi'), ' ').replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ').replace(/\b(19|20)\d{2}\b/g, ' ').replace(/\b(?:top|first|last|previous|next)\s+\d{1,2}\b/gi, ' ').replace(/\b\d{1,2}\s+(?:days?|weeks?|months?|periods?)\b/gi, ' ');
      const nums = stripped.match(/[-−]?\d[\d,]*(?:\.\d+)?/g) || [];
      const off = nums.filter((s) => { const x = Math.abs(Number(s.replace(/[,−]/g, ''))); if (!isFinite(x)) return false; return !vals.some((v) => { const a = Math.abs(v); return [0, 1, 2].some((dp) => Math.abs(Number(a.toFixed(dp)) - x) < 1e-9) || Math.abs(Math.round(a) - x) < 1e-9; }); });
      if (off.length) { bad.push(...off); removed.push(sen); return; }
      keep.push(sen);
    });
    return { ok: !bad.length && !removed.length, text: keep.join(' '), bad, removed };
  }

  /** Free text checked against facts with meaning: a number must match a fact's displayed value AND, when the
   *  sentence names events or metrics, a fact of that event/metric (catches a valid number on the wrong metric). */
  function checkNarrativeFacts(text, facts) {
    const sentences = String(text || '').split(/(?<=[.!?])\s+/).filter((x) => x.trim()); const bad = [], removed = [], keep = [];
    const events = uniq(facts.filter((f) => f.event).map((f) => f.event)).sort((a, b) => b.length - a.length);
    const shows = (f, x) => { const v = f.unit === 'ratio' ? f.value * 100 : f.value; const a = Math.abs(v); return [0, 1, 2].some((dp) => Math.abs(Number(a.toFixed(dp)) - x) < 1e-9); };
    sentences.forEach((sen) => {
      if (CAUSAL_RE.test(sen) && !HEDGE_RE.test(sen)) { removed.push(sen); return; }
      let stripped = sen.replace(MONTH_DATE, ' ').replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ').replace(/\b(19|20)\d{2}\b/g, ' ');
      events.forEach((n) => { stripped = stripped.split(n).join(' @@EV@' + n + '@@ '); });
      const clauses = stripped.split(/[,;]|\b(?:and|while|whereas|but)\b/i); let off = [];
      clauses.forEach((cl) => {
        const named = events.filter((n) => cl.includes('@@EV@' + n + '@@'));
        const mw = METRIC_WORDS.filter(([, re]) => re.test(cl)).map(([id]) => id);
        (cl.replace(/@@EV@[^@]*@@/g, ' ').match(/[-−]?\d[\d,]*(?:\.\d+)?/g) || []).forEach((sx) => {
          const x = Math.abs(Number(sx.replace(/[,−]/g, ''))); if (!isFinite(x)) return;
          let cand = facts.filter((f) => shows(f, x)); if (!cand.length) { off.push(sx); return; }
          if (named.length) cand = cand.filter((f) => f.event && named.includes(f.event));
          else if (mw.length) cand = cand.filter((f) => !f.event && mw.includes(f.metric));
          if (!cand.length) off.push(sx + ' (belongs to a different metric or event)');
        });
      });
      if (off.length) { bad.push(...off); removed.push(sen); return; }
      keep.push(sen);
    });
    return { ok: !bad.length && !removed.length, text: keep.join(' '), bad, removed };
  }

  /* ---------- request intent (one router for the chat box, the report pipeline and the loader) ----------
     Decided from the slots a request states (period, website, channels, exact events, metrics, breakdowns, sections,
     comparison), not from a single trigger word. "report", "show", "compare", "analyse", "table" and "export" all
     reach the same validated pipeline; the word only picks the presentation (answer, table or report). */
  const FORMAT_REPORT = /\b(report|reporting|pdf|export|download|charts?|graphs?|plot(?:ted)?|visuali[sz]e|visuali[sz]ation)\b/i; // r14: charts exist only in the report
  const FORMAT_TABLE = /\b(table|tabular|grid|spreadsheet|csv)\b/i;
  const DATA_VERB = /\b(show|give|get|pull|list|display|compare|comparison|analy[sz]e|analysis|break(?:\s+it)?\s*down|breakdown|table|report|export|download|how many|how much|what (?:were|was|is|are)|totals?|count|number of|percent(?:age)?s?|rates?|trend|figures|numbers|metrics)\b/i;
  const WHY_Q = /^\s*(?:why\b|what should\b|how (?:can|do|should|could) (?:i|we)\b|recommend|suggest|explain why\b|what (?:caused|explains)\b|what can (?:i|we) do\b)/i;
  const REUSE_REF = /\b(?:that|those|these|this|it|them|same|the (?:figures|numbers|data|results|answer|above))\b/i;
  const RESHAPE = /\b(?:show|put|present|format|turn|make|give|display|convert|export|download|as)\b/i;
  function formatOf(text) { const t = String(text || ''); return FORMAT_REPORT.test(t) ? 'report' : FORMAT_TABLE.test(t) ? 'table' : 'answer'; }
  /** r: a request reading (dates, site, channels, channelWhy, events, amb, metrics, breakdowns, sections,
   *  defaultSections, targets, sort, limit, compare, ga4ish). ctx: {hasLast, followUp, viewCommand, lastFormat}.
   *  Returns {intent: data|followup|view|chat|none, format: answer|table|report, reuse, slots, why[]}. */
  function classifyIntent(text, r, ctx) {
    ctx = ctx || {}; r = r || {}; const t = String(text || '').trim(); const why = [];
    const format = formatOf(t);
    const secs = (r.sections || []).filter((x) => x !== 'daily' && !(r.defaultSections || []).includes(x));
    const slots = {
      period: !!(r.dates && r.dates.cur), site: r.site && r.site.props ? r.site.props.length : 0,
      events: (r.events || []).length + (r.amb || []).length, channels: r.channelWhy ? (r.channels || []).length : 0,
      metrics: (r.metrics || []).length, breakdowns: (r.breakdowns || []).length, sections: secs.length,
      targets: (r.targets || []).length, sort: r.sort || r.limit ? 1 : 0, compare: !!r.compare, ga4ish: !!r.ga4ish,
    };
    const data = slots.events + slots.channels + slots.metrics + slots.breakdowns + slots.sections + slots.targets + slots.sort + (slots.ga4ish ? 1 : 0);
    const res = (intent, f, reuse, w) => ({ intent, format: f, reuse: !!reuse, slots, why: why.concat(w || []) });
    if (!t) return res('none', format, false);
    if (/^\s*(?:undo|reset)\b/i.test(t)) return res('view', format, false, ['undo or reset of the dashboard view']);
    if (ctx.hasLast && REUSE_REF.test(t) && RESHAPE.test(t) && !data && !slots.period && !slots.site && !slots.compare && t.length <= 160 && (format !== 'answer' || /\b(?:figures|numbers|results|answer|data)\b/i.test(t)))
      return res('followup', format, true, ['refers to the previous result and only changes how it is presented']);
    if (WHY_Q.test(t) && format === 'answer') return res('chat', format, false, ['asks for reasons or advice (the assistant agent answers, using the shared data tools)']);
    if (ctx.hasLast && ctx.followUp) return res('followup', format === 'answer' && ctx.lastFormat ? ctx.lastFormat : format, false, ['changes settings of the previous result']);
    if (ctx.viewCommand && format === 'answer' && !slots.events && !slots.metrics && !slots.breakdowns && !slots.targets && !slots.ga4ish && !slots.channels) return res('view', format, false, ['dashboard view command']);
    if (format === 'report') return res('data', format, false, ['asks for a report, export or download']);
    if (format === 'answer' && t.length < 60 && !slots.period && !slots.site && !slots.compare && !slots.events && !slots.metrics && !slots.breakdowns && !slots.channels && !slots.targets && !slots.sort) return res('chat', format, false, ['short request without data settings (view change or question for the assistant agent)']);
    if (data && (DATA_VERB.test(t) || slots.period || slots.events || slots.compare)) return res('data', format, false, ['states data to retrieve (' + Object.keys(slots).filter((k) => slots[k] && k !== 'ga4ish').join(', ') + ')']);
    return res('chat', format, false, ['no data request was found']);
  }
  /** Light pre-check used while the report module is still loading (no website / event lists yet). */
  const QUICK_DATA = /\b[a-z][a-z0-9]*_[a-z0-9_]+\b|\b(?:sessions?|users?|clicks|impressions|ctr|conversions?|events?|revenue|traffic|organic|paid search|direct|referral|display|channels?|landing pages?|queries|ga4|search console)\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|\b\d{4}-\d{2}-\d{2}\b/i;
  function quickIntent(text) {
    const t = String(text || '').trim(); if (!t || /^\s*(?:undo|reset)\b/i.test(t)) return 'pass';
    if (FORMAT_REPORT.test(t) || FORMAT_TABLE.test(t)) return 'hold';
    if (WHY_Q.test(t)) return 'pass';
    return QUICK_DATA.test(t) && DATA_VERB.test(t) ? 'hold' : REUSE_REF.test(t) && RESHAPE.test(t) ? 'hold' : 'pass';
  }

  /* ---------- assistant data tools -> the same validated spec ---------- */
  const GSC_OPS = { contains: 'contains', equals: 'equals', not_contains: 'notContains', notContains: 'notContains' };
  /** Turns an assistant tool call (query_ga4 / query_search_console) into a report spec. Explicit dates, channel,
   *  exact events and comparison in the tool input win; the dashboard period is used only when no dates were given
   *  and that is recorded. A comparison is added only when asked for. */
  function agentQuerySpec(tool, i, ctx) {
    i = i && typeof i === 'object' ? i : {}; ctx = ctx || {}; const errs = [], notes = [];
    const view = ctx.view || {}; const rng = (a, b) => (a && b ? { start: String(a), end: String(b) } : null);
    let cur = rng(i.start, i.end), src = 'request';
    if (!cur) { if (i.period === 'comparison') { cur = view.cmp || null; src = 'dashboard comparison period'; if (!cur) errs.push('No comparison period is set on the dashboard; give start and end dates.'); } else { cur = view.cur || null; src = 'dashboard period (no dates were given)'; } }
    let cmp = rng(i.compare_start, i.compare_end), cmpKind = cmp ? 'explicit' : 'none';
    if (!cmp && cur && validRange(cur) && i.compare === 'previous_period') { const n = nDays(cur); cmp = { start: addDay(cur.start, -n), end: addDay(cur.start, -1) }; cmpKind = 'previous_period'; }
    if (!cmp && cur && validRange(cur) && i.compare === 'previous_year') { cmp = { start: shiftYear(cur.start, -1), end: shiftYear(cur.end, -1) }; cmpKind = 'previous_year'; }
    notes.push('Period: ' + (cur ? cur.start + ' to ' + cur.end : 'none') + ' (' + src + ').' + (cmp ? ' Comparison: ' + cmp.start + ' to ' + cmp.end + ' (' + cmpKind.replace('_', ' ') + ').' : ' No comparison (none was asked for).'));
    const base = { site: ctx.site, ids: ctx.ids || {}, cur, cmp, cmpKind, channels: i.channel ? [String(i.channel)] : [], events: (Array.isArray(i.events) ? i.events : []).map((n) => ({ name: String(n), requested_as: String(n) })), assumptions: notes.slice(), sources: { period: src } };
    if (tool === 'query_ga4') {
      const dims = (Array.isArray(i.dims) ? i.dims : []).map(String).slice(0, 2);
      const metrics = (Array.isArray(i.metrics) && i.metrics.length ? i.metrics : ['sessions']).map(String).filter((m) => m !== 'sessions');
      if (dims.includes('eventName') && !base.events.length) errs.push('To report events, name the exact GA4 event names in "events" (they are never guessed or combined).');
      base.daily = dims.includes('date'); base.breakdowns = dims.filter((d) => d !== 'date' && d !== 'eventName');
      base.metrics = metrics; base.sections = [];
      if (i.order_by && base.breakdowns.length) base.sort = { by: /^event:/.test(i.order_by) || i.order_by === 'sessions' || GA4_METRICS[i.order_by] ? String(i.order_by) : 'sessions', dir: i.order === 'asc' ? 'asc' : 'desc', dim: base.breakdowns[0] };
      base.limit = i.limit;
    } else if (tool === 'query_search_console') {
      base.ga4 = false; base.sections = ['search_console'];
      const filters = [];
      if (i.query_contains) filters.push({ dim: 'query', op: 'contains', expr: String(i.query_contains) });
      if (i.page_contains) filters.push({ dim: 'page', op: 'contains', expr: String(i.page_contains) });
      (Array.isArray(i.filters) ? i.filters : []).forEach((f) => filters.push(f));
      base.gscQuery = { dims: (Array.isArray(i.dims) && i.dims.length ? i.dims : ['query']).map(String).slice(0, 2), filters, orderBy: i.order_by || 'clicks' };
    } else errs.push('Unknown data tool ' + tool + '.');
    const v = validateSpec(base, { today: ctx.today });
    return { spec: v.spec, errors: errs.concat(v.errors), warnings: v.warnings, ok: !errs.length && v.ok };
  }

  /* ---------- evidence for the assistant: computed on the complete result, then reduced ---------- */
  const fv = (f) => (!f ? { value: null, status: 'missing' } : { value: f.st === 'ok' || f.st === 'zero' ? f.v : null, status: f.st === 'zero' ? 'confirmed_zero' : f.st, note: f.note });
  const r4 = (v) => (v == null || !isFinite(v) ? null : Math.round(v * 10000) / 10000);
  function pctOut(n, d, basis) { const p = pct(n && (n.st === 'ok' || n.st === 'zero') ? n.v : null, d && (d.st === 'ok' || d.st === 'zero') ? d.v : null); return { value: p.value == null ? null : Math.round(p.value * 100) / 100, display: fmtPct(p), basis }; }
  /** spec + canonical dataset -> what the assistant model sees: authoritative totals (dedicated period-total
   *  queries), the comparison only when requested, rankings sorted on the complete row set, and explicit row counts,
   *  completeness and truncation labels. opts: {limit (1-50), sortBy}. */
  function evidence(spec, ds, opts) {
    opts = opts || {}; const lim = Math.max(1, Math.min(50, parseInt(opts.limit, 10) || 25));
    const per = (ds.periods || []).filter((p) => p.id === 'cur' || p.id === 'cmp');
    const out = { mapping_version: MAPPING_VERSION, request_id: ds.rid || null, website: spec.site && spec.site.domain, periods: per.map((p) => ({ id: p.id, start: p.start, end: p.end })), comparison: spec.cmp ? spec.cmpKind : 'none (not requested)', filters: { channel: spec.channels.length ? spec.channels.slice() : 'all traffic', events: spec.eventMode === 'all' ? 'all recorded events (' + evList(spec, ds).length + ')' : spec.events.map((e) => e.name) }, assumptions: (spec.assumptions || []).slice(0, 6) };
    let rowsInfo = null;
    if (ds.ga4) {
      const G = ds.ga4; out.source = 'GA4 Data API (first-party)'; out.property = G.property; out.time_zone = G.timeZone; out.data_quality = G.quality; out.status = G.status;
      if (G.errors.length) out.errors = G.errors.map((e) => e.purpose + ': ' + e.error);
      out.totals = {}; out.totals_basis = 'Period totals come from a dedicated GA4 query with no dimensions. They are not sums of the rows below (GA4 estimates sessions as unique session IDs).';
      per.forEach((p) => { const o = G.totals[p.id]; if (!o) return; const t = { sessions: fv(o.sessions) }; spec.metrics.forEach((k) => (t[k] = fv(o.metrics[k]))); if (evList(spec, ds).length) { t.events = {}; evList(spec, ds).forEach((e) => { const n = e.name; t.events[n] = { count: fv(o.events[n]), sessions_with_event: fv(o.eventSessions[n]), percent: pctOut(spec.rateBasis === 'session' ? o.eventSessions[n] : o.events[n], o.sessions, RATE_BASIS[spec.rateBasis]) }; }); } out.totals[p.id] = t; });
      if (out.totals.cur && out.totals.cmp) { const c = (a, b) => { const x = change(a.value, b.value); return { abs: x.abs, pct: x.pct == null ? null : Math.round(x.pct * 100) / 100 }; }; out.change_vs_comparison = { sessions: c(out.totals.cur.sessions, out.totals.cmp.sessions) }; spec.events.forEach((e) => (out.change_vs_comparison[e.name] = c(out.totals.cur.events[e.name].count, out.totals.cmp.events[e.name].count))); }
      const d = spec.breakdowns[0];
      if (d && G.breakdowns[d]) {
        const B = G.breakdowns[d]; const by = opts.sortBy || (spec.sort && spec.sort.by) || 'sessions'; const dir = spec.sort && spec.sort.dir === 'asc' ? 1 : -1;
        const val = (r) => (by === 'sessions' ? r.cur.sessions : /^event:/.test(by) ? r.cur.events[by.slice(6)] : r.cur.metrics[by]);
        const all = B.rows.slice().sort((a, b) => dir * ((val(a) == null ? -Infinity : val(a)) - (val(b) == null ? -Infinity : val(b))) || String(a.key).localeCompare(String(b.key)));
        const fetched = B.rowsReturned || B.rows.length;
        rowsInfo = { dimension: d, sorted_by: by + (dir > 0 ? ' ascending' : ' descending'), rows_in_source: B.rowCount, rows_retrieved: fetched, complete: !B.cut, rows_shown: Math.min(lim, all.length), truncated: all.length > lim || !!B.cut || !!B.trimmed, status: B.status, items: all.slice(0, lim).map((r) => { const o = { [d]: r.key, sessions: r.cur.sessions }; spec.metrics.forEach((k) => (o[k] = r4(r.cur.metrics[k]))); spec.events.forEach((e) => (o[e.name] = r.cur.events[e.name])); if (r.cmp) o.comparison_sessions = r.cmp.sessions; return o; }) };
        if (B.trimmed) rowsInfo.note = 'The server kept the top ' + B.rows.length + ' of ' + fetched + ' rows after ranking the complete set.';
      } else if (spec.daily && G.daily) {
        const rows = G.daily.rows || []; const okR = rows.filter((r) => r.status !== 'no_data'); const sum = okR.reduce((a, r) => a + (r.sessions || 0), 0); const tot = G.totals.cur && G.totals.cur.sessions;
        rowsInfo = { dimension: 'date', sorted_by: 'date ascending', rows_in_source: rows.length, rows_retrieved: rows.length, complete: G.daily.status !== 'error', rows_shown: Math.min(rows.length, 62), truncated: rows.length > 62, status: G.daily.status, items: rows.slice(0, 62).map((r) => { const o = { date: r.date, status: r.status, sessions: r.sessions }; spec.events.forEach((e) => (o[e.name] = r.events[e.name])); return o; }), daily_sessions_sum: sum, note: tot && tot.v != null && sum !== tot.v ? 'Daily sessions add up to ' + sum + '; the period-total query returns ' + tot.v + '. Each day is a separate GA4 estimate, so the two need not match; the cause of this difference has not been verified. Use the period total for the period.' : undefined };
      }
    }
    if (ds.gsc) {
      const S = ds.gsc; out.source = out.source ? out.source + ' + Search Console' : 'Search Console (first-party)'; out.search_console = { site: S.site, status: S.status, totals: {}, totals_basis: 'Totals come from a Search Console query with no dimension, so they include anonymised queries that are never listed as query rows.' };
      if (S.errors.length) out.search_console.errors = S.errors.map((e) => e.purpose + ': ' + e.error);
      per.forEach((p) => { const t = S.totals[p.id]; if (t) out.search_console.totals[p.id] = { clicks: t.clicks, impressions: t.impressions, ctr_percent: t.ctr == null ? null : Math.round(t.ctr * 10000) / 100, average_position: t.position == null ? null : Math.round(t.position * 10) / 10, status: t.st === 'zero' ? 'confirmed_zero' : t.st }; });
      const T = S.tables.custom && S.tables.custom.cur;
      if (T) {
        const ob = (spec.gscQuery && spec.gscQuery.orderBy) || 'clicks'; const asc = ob === 'position';
        const key = (r) => T.dims.map((x) => r[x]).join(' | ');
        const cm = S.tables.custom.cmp ? new Map(S.tables.custom.cmp.rows.map((r) => [key(r), r])) : null;
        const all = T.rows.slice().sort((a, b) => (asc ? a[ob] - b[ob] : b[ob] - a[ob]) || b.impressions - a.impressions);
        const sumC = T.rows.reduce((a, r) => a + (r.clicks || 0), 0), sumI = T.rows.reduce((a, r) => a + (r.impressions || 0), 0);
        rowsInfo = { dimension: T.dims.join(' + '), filters: (spec.gscQuery.filters || []).map((f) => f.dim + ' ' + f.op + ' "' + f.expr + '"'), sorted_by: ob + (asc ? ' ascending' : ' descending'), rows_retrieved: T.rows.length, complete: T.complete, rows_shown: Math.min(lim, all.length), truncated: all.length > lim || !T.complete, items: all.slice(0, lim).map((r) => { const o = {}; T.dims.forEach((x) => (o[x] = r[x])); o.clicks = r.clicks; o.impressions = r.impressions; o.ctr_percent = r.ctr == null ? null : Math.round(r.ctr * 10000) / 100; o.position = r.position == null ? null : Math.round(r.position * 10) / 10; if (cm) { const c = cm.get(key(r)); o.comparison_clicks = c ? c.clicks : 0; } return o; }), sum_of_retrieved_rows: { clicks: sumC, impressions: sumI, note: T.dims.includes('query') ? 'Rows grouped by query exclude anonymised queries, so this sum is lower than the totals above.' : 'Sum of the retrieved rows only.' } };
        if (!T.complete) rowsInfo.note = 'Search Console returned more rows than were retrieved (' + T.rows.length + '); the ranking covers the retrieved rows only.';
      }
    }
    if (rowsInfo && ds.gsc && rowsInfo.dimension !== 'date' && !ds.ga4) rowsInfo.source_limits = GSC_LIMITS;
    if (rowsInfo) { rowsInfo.label = (rowsInfo.complete ? 'All ' + rowsInfo.rows_retrieved + ' rows the API returned were retrieved' : 'Only ' + rowsInfo.rows_retrieved + ' rows' + (rowsInfo.rows_in_source ? ' of ' + rowsInfo.rows_in_source : '') + ' were retrieved') + (rowsInfo.truncated ? '; the ' + rowsInfo.rows_shown + ' listed here are the top rows by ' + rowsInfo.sorted_by + ', not the complete dataset.' : '; all are listed.'); out.rows = rowsInfo; }
    if ((spec.filters || []).length) out.filters = describeFilters(spec.filters);
    return out;
  }

  /* ---------- verified facts and structured narrative claims ---------- */
  /** Every figure the narrative may cite, with its meaning: metric, event, source, property, period, filters, unit
   *  and calculation basis. Values are rendered by code; the model only references ids. */
  /** State of a derived figure: failed if an input failed, no data / no match if an input has none, else n/a or ok. */
  function stOf(inputs, na) { const sts = inputs.map((f) => (f ? f.st : 'missing')); return sts.includes('error') || sts.includes('missing') ? 'error' : sts.includes('no_data') ? 'no_data' : sts.includes('no_match') ? 'no_match' : sts.includes('unconfirmed') ? 'unconfirmed' : na ? 'na' : 'ok'; }
  const gscWanted = (spec, m) => !(spec.gscMetrics || []).length || spec.gscMetrics.includes(m);
  function factsOf(spec, ds) {
    const out = []; const per = {}; (ds.periods || []).forEach((p) => (per[p.id] = p));
    const ch = (spec.channels.length ? spec.channels.join(' or ') : 'all traffic') + ((spec.filters || []).length ? ' · ' + describeFilters(spec.filters, 'ga4') : '');
    const add = (o) => out.push(o);
    const G = ds.ga4;
    if (G) {
      ['cur', 'cmp'].forEach((pid) => {
        const o = G.totals[pid]; const P = per[pid]; if (!o || !P) return;
        const b = { source: 'GA4', property: G.property, period: pid, start: P.start, end: P.end, filters: 'channel: ' + ch };
        add(Object.assign({ id: 'ga4.sessions.' + pid, metric: 'sessions', label: 'Sessions', unit: 'count', basis: 'period-total query (no dimensions)', value: o.sessions.v, st: o.sessions.st }, b));
        spec.metrics.forEach((k) => add(Object.assign({ id: 'ga4.' + k + '.' + pid, metric: k, label: GA4_METRICS[k].label, unit: GA4_METRICS[k].kind === 'r' ? 'ratio' : GA4_METRICS[k].kind === 's' ? 'seconds' : 'count', basis: 'period-total query', value: o.metrics[k] ? o.metrics[k].v : null, st: o.metrics[k] ? o.metrics[k].st : 'missing' }, b)));
        evList(spec, ds).forEach((e) => {
          const n = e.name; const c = o.events[n], s = o.eventSessions[n];
          add(Object.assign({ id: 'ga4.event.' + n + '.count.' + pid, metric: 'eventCount', event: n, label: n + ' event count', unit: 'count', basis: 'exact event name, eventCount', value: c.v, st: c.st }, b));
          add(Object.assign({ id: 'ga4.event.' + n + '.sessions.' + pid, metric: 'sessionsWithEvent', event: n, label: 'sessions with ' + n, unit: 'count', basis: 'exact event name, sessions', value: s.v, st: s.st }, b));
          const num = spec.rateBasis === 'session' ? s : c; const p = pct(num.v, o.sessions.v);
          add(Object.assign({ id: 'ga4.event.' + n + '.pct.' + pid, metric: 'conversionPct', event: n, label: n + ' ' + (spec.rateBasis === 'session' ? 'session-based' : 'event-count-based') + ' percentage', unit: 'percent', basis: spec.rateBasis, value: p.value, st: stOf([num, o.sessions], p.na) }, b));
        });
      });
      if (G.totals.cur && G.totals.cmp) {
        const b = { source: 'GA4', property: G.property, period: 'change', start: per.cur.start, end: per.cur.end, filters: 'channel: ' + ch, basis: 'change from comparison to current (%)' };
        const chg = (id, metric, event, a, z) => { const x = change(a.v, z.v); add(Object.assign({ id, metric, event, label: (event || metric) + ' change', unit: 'change_pct', value: x.pct, st: stOf([a, z], x.pct == null) }, b)); };
        chg('ga4.sessions.change', 'sessions', undefined, G.totals.cur.sessions, G.totals.cmp.sessions);
        evList(spec, ds).forEach((e) => chg('ga4.event.' + e.name + '.count.change', 'eventCount', e.name, G.totals.cur.events[e.name], G.totals.cmp.events[e.name]));
      }
    }
    const S = ds.gsc;
    if (S) ['cur', 'cmp'].forEach((pid) => {
      const t = S.totals[pid]; const P = per[pid]; if (!t || !P) return;
      const b = { source: 'Search Console', property: S.site, period: pid, start: P.start, end: P.end, filters: 'web search, all queries' + ((spec.filters || []).length ? ' · ' + describeFilters(spec.filters, 'gsc') : ''), st: t.st, basis: 'no-dimension totals' };
      [['clicks', 'Search Console clicks', 'count'], ['impressions', 'Search Console impressions', 'count'], ['ctr', 'Search Console CTR', 'ratio'], ['position', 'Average position', 'position']]
        .filter(([m]) => gscWanted(spec, m)).forEach(([m, label, unit]) => add(Object.assign({ id: 'gsc.' + m + '.' + pid, metric: m, label, unit, value: t[m] }, b)));
    });
    if (G && G.quality && G.quality.filterNoMatch) out.forEach((f) => { if (f.source === 'GA4' && f.st === 'zero') { f.st = 'no_match'; f.value = null; } });
    if (S && S.filterNoMatch) out.forEach((f) => { if (f.source === 'Search Console' && f.st === 'zero') { f.st = 'no_match'; f.value = null; } });
    return out;
  }
  const fmtFact = (f) => {
    if (!f || f.value == null) return f && f.st === 'na' ? 'N/A' : 'unavailable';
    const v = f.value; const g = (x, d) => Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
    if (f.unit === 'percent') return g(v, 2) + '%';
    if (f.unit === 'ratio') return g(v * 100, 2) + '%';
    if (f.unit === 'change_pct') return (v > 0 ? '+' : '') + g(v, 1) + '%';
    if (f.unit === 'position') return g(v, 1);
    if (f.unit === 'seconds') return g(v, 0) + ' s';
    return g(v, Number.isInteger(v) ? 0 : 2);
  };
  const PLACE = /\{([A-Za-z0-9_.:-]+)\}/g;
  const CAUSAL_RE = /\b(caused|causes|because of|due to|led to|leads to|resulted in|drove|driven by|as a result of|thanks to)\b/i;
  const HEDGE_RE = /\b(may|might|could|possibly|likely|suggests?|appears?|consistent with|hypothesis|one explanation|not proven|to confirm|check whether|perhaps|potentially)\b/i;
  const PREV_RE = /\b(previous|prior|preceding|comparison|earlier|before|last (?:week|month|period|year)|a (?:week|month|year) (?:ago|earlier|before)|from|was|were|had been)\b/i;
  const CUR_RE = /\b(this (?:week|month|period|year)|current|latest|now|to)\b/i;
  const METRIC_WORDS = [['sessions', /\bsessions?\b/i], ['clicks', /\bclicks?\b/i], ['impressions', /\bimpressions?\b/i], ['ctr', /\bctr\b|\bclick-through\b/i], ['position', /\bposition\b|\branking\b/i], ['keyEvents', /\bkey events?\b/i], ['totalRevenue', /\brevenue\b/i], ['newUsers', /\bnew users?\b/i], ['totalUsers', /\b(?:total )?users\b/i], ['engagedSessions', /\bengaged sessions?\b/i], ['screenPageViews', /\b(?:page ?)?views\b/i]];
  const MONTH_DATE = new RegExp('\\b' + '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)' + '\\.?\\s+\\d{1,2}(?:\\s*[–-]\\s*(?:[a-z]+\\.?\\s+)?\\d{1,2})?(?:,?\\s+\\d{4})?', 'gi');
  /** Checks structured claims [{kind: measured|hypothesis, text}] whose figures are {fact_id} placeholders.
   *  A claim is rejected when: a placeholder is unknown or unavailable; it contains a free number; a measured claim
   *  cites no figure or states a cause as fact; a hypothesis is not worded as one; the words around a placeholder
   *  name a different event or metric, a different period, or a different percentage denominator than the figure.
   *  Returns {ok, claims (accepted, rendered), rejected [{text, kind, why[]}]}. */
  function checkClaims(claims, facts) {
    const byId = new Map((facts || []).map((f) => [f.id, f]));
    const events = uniq((facts || []).filter((f) => f.event).map((f) => f.event)).sort((a, b) => b.length - a.length);
    const accepted = [], rejected = [];
    (Array.isArray(claims) ? claims : []).slice(0, 24).forEach((c) => {
      const kind = c && ['hypothesis', 'recommendation'].includes(c.kind) ? c.kind : 'measured'; const text = String((c && c.text) || '').replace(/\s+/g, ' ').trim().slice(0, 700); const why = [];
      if (!text) return;
      const marks = []; let m; PLACE.lastIndex = 0; while ((m = PLACE.exec(text))) marks.push({ id: m[1], s: m.index, e: m.index + m[0].length });
      marks.forEach((k) => { const f = byId.get(k.id); if (!f) why.push('{' + k.id + '} is not a verified figure'); else if (!(f.st === 'ok' || f.st === 'zero')) why.push('{' + k.id + '} is unavailable (' + f.st + ')'); });
      let bare = text.replace(PLACE, ' ').replace(MONTH_DATE, ' ').replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ').replace(/\b(?:19|20)\d{2}\b/g, ' ');
      events.forEach((n) => { bare = bare.split(n).join(' '); });
      if (/\d/.test(bare)) why.push('contains a number that is not a verified-figure placeholder');
      if (kind === 'measured' && !marks.length) why.push('a measured finding must cite at least one verified figure');
      if (kind === 'measured' && CAUSAL_RE.test(text) && !HEDGE_RE.test(text)) why.push('states a cause as a measured fact');
      if (kind === 'recommendation' && CAUSAL_RE.test(text) && !HEDGE_RE.test(text)) why.push('a recommendation must not state a cause as fact');
      if (kind === 'hypothesis' && !HEDGE_RE.test(text)) why.push('a hypothesis must be worded as one (may, might, could, possibly ...)');
      marks.forEach((k, idx) => {
        const f = byId.get(k.id); if (!f) return;
        const prevEnd = idx ? marks[idx - 1].e : 0; let left = text.slice(prevEnd, k.s); const sb = Math.max(left.lastIndexOf('. '), left.lastIndexOf('; ')); if (sb >= 0) left = left.slice(sb + 2);
        let right = text.slice(k.e, idx + 1 < marks.length ? marks[idx + 1].s : text.length); const cut = right.search(/[,;.]|\b(?:and|while|whereas|but|versus|vs\.?|compared)\b/i); if (cut >= 0) right = right.slice(0, cut);
        const win = left + ' ' + right;
        const named = events.filter((n) => new RegExp('(^|[^A-Za-z0-9_])' + n + '([^A-Za-z0-9_]|$)').test(win));
        if (f.event && named.length && !named.includes(f.event)) why.push('{' + k.id + '} is the ' + f.event + ' figure but the sentence attaches it to ' + named.join(', '));
        if (!f.event && named.length && f.source === 'GA4' && !/\bsessions?\b/i.test(win)) why.push('{' + k.id + '} is ' + f.label + ' but the sentence attaches it to the event ' + named.join(', '));
        if (!named.length) { const mw = METRIC_WORDS.filter(([, re]) => re.test(win)).map(([id]) => id); const own = f.metric === 'sessionsWithEvent' || f.metric === 'conversionPct' ? 'sessions' : f.metric; if (mw.length && !mw.includes(own)) why.push('{' + k.id + '} is ' + f.label + ' but the sentence calls it ' + mw.join('/')); }
        const lw = left.slice(-48);
        if (f.period === 'cur' && PREV_RE.test(lw) && !CUR_RE.test(lw) && /\b(previous|prior|preceding|comparison|earlier|last (?:week|month|period|year)|ago)\b/i.test(lw)) why.push('{' + k.id + '} is a current-period figure but is described as the comparison period');
        if (f.period === 'cmp' && /\b(this (?:week|month|period)|current period|latest)\b/i.test(lw) && !/\b(previous|prior|comparison|earlier|last (?:week|month|period|year))\b/i.test(lw)) why.push('{' + k.id + '} is a comparison-period figure but is described as the current period');
        if (f.unit === 'percent' && f.basis === 'event_count' && /\bsessions? with\b|\bsession-based\b|\bof (?:the )?sessions that\b/i.test(win)) why.push('{' + k.id + '} is event-count-based (events ÷ sessions) but is described as a share of sessions with the event');
        if (f.unit === 'percent' && f.basis === 'session' && /\bevent-count\b|\bper event\b|\bevents per\b/i.test(win)) why.push('{' + k.id + '} is session-based but is described as event-count-based');
        if (f.unit === 'count' && /\bpercent|%|\brate\b/i.test(right.slice(0, 12))) why.push('{' + k.id + '} is a count but is written as a percentage');
      });
      if (why.length) rejected.push({ text, kind, why: uniq(why) });
      else accepted.push({ kind, priority: ['high', 'medium', 'low'].includes(c.priority) ? c.priority : undefined, text, ids: marks.map((k) => k.id), rendered: text.replace(PLACE, (x, id) => fmtFact(byId.get(id))) });
    });
    return { ok: !rejected.length, claims: accepted, rejected };
  }

  /* ---------- cache keys ---------- */
  /** Everything that changes the answer is in the key: who (hashed Google identity + login), source, property,
   *  the exact request body and the mapping version. */
  const cacheKeyParts = (o) => stable({ v: MAPPING_VERSION, who: o.who, login: o.login, source: o.source, property: o.property, body: o.body });

  /** Remove anything secret-looking before a query is shown in diagnostics or logs. */
  function sanitize(o) {
    const SECRET = /token|secret|password|api[_-]?key|authorization|cookie|bearer/i;
    const walk = (v) => { if (Array.isArray(v)) return v.map(walk); if (v && typeof v === 'object') { const r = {}; Object.keys(v).forEach((k) => { if (SECRET.test(k)) return; r[k] = walk(v[k]); }); return r; } if (typeof v === 'string' && /^ya29\.|^Bearer /.test(v)) return '[removed]'; return v; };
    return walk(o);
  }

  /* ---------- interactive report kit (added r6, 2026-11-02) ----------
     KITCORE: pure helpers (filter, sort, format, CSV, XLSX, page view, table and chart HTML). Used by the report builder
     for the first render and by KIT in the report page. KIT binds the controls of a report page: column sorting, text and
     range filters, the landing-page filter (charts, totals and the query table follow it; clearing it restores the whole
     site), CSV / Excel downloads of exactly the rows shown, and date / country / search-type changes (re-run by the
     dashboard when the report is open there; fixed in a downloaded file, which says so). Both functions are
     self-contained so the report can embed their source (kitSource) and work offline. */
  function KITCORE() {
    const isNum = (v) => typeof v === 'number' && isFinite(v);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    function fmt(v, type) {
      if (v == null || v === '' || (typeof v === 'number' && !isFinite(v))) return 'N/A';
      if (type === 'int') return Math.round(v).toLocaleString('en-US');
      if (type === 'pct') return (v * 100).toFixed(2) + '%';
      if (type === 'pos') return Number(v).toFixed(1);
      if (type === 'num') return Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
      return String(v);
    }
    function filterRows(rows, cols, st) {
      st = st || {}; const q = String(st.q || '').trim().toLowerCase();
      const rng = st.range || {};
      return rows.filter((r) => {
        if (q && !cols.some((c) => (c.type === 'text' || c.type === 'url' || c.type === 'date') && String(r[c.k] == null ? '' : r[c.k]).toLowerCase().includes(q))) return false;
        for (const k of Object.keys(rng)) {
          const c = cols.find((x) => x.k === k); if (!c) continue; const lo = rng[k].min, hi = rng[k].max; const v = r[k];
          const cv = (x) => (c.type === 'date' ? String(x) : c.type === 'pct' ? Number(x) / 100 : Number(x));
          if (lo !== '' && lo != null) { if (v == null || (c.type === 'date' ? String(v) < cv(lo) : !(isNum(v) && v >= cv(lo)))) return false; }
          if (hi !== '' && hi != null) { if (v == null || (c.type === 'date' ? String(v) > cv(hi) : !(isNum(v) && v <= cv(hi)))) return false; }
        }
        return true;
      });
    }
    function sortRows(rows, k, dir) {
      const m = dir === 'asc' ? 1 : -1;
      return rows.map((r, i) => [r, i]).sort((a, b) => {
        const x = a[0][k], y = b[0][k];
        if (x == null && y == null) return a[1] - b[1]; if (x == null) return 1; if (y == null) return -1;
        const d = isNum(x) && isNum(y) ? x - y : String(x).localeCompare(String(y));
        return d ? d * m : a[1] - b[1];
      }).map((x) => x[0]);
    }
    const exportValue = (v, type) => (v == null || v === '' ? 'N/A' : type === 'pct' ? Math.round(v * 1e6) / 1e4 : type === 'pos' ? Math.round(v * 100) / 100 : v);
    const headOf = (c) => c.h + (c.type === 'pct' ? ' (%)' : '') + (c.src ? ' [' + c.src + ']' : '');
    /* meta: [[label, value], ...] written above the table (CSV) or on a second sheet (Excel): scope, filters, sort,
       completeness and estimate definitions travel with the rows (r7). The table starts after one empty line. */
    function csv(cols, rows, meta) {
      const e = (v) => { let s = String(v); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
      const head = (meta || []).map((m) => e(m[0]) + ',' + e(m[1] == null ? '' : m[1]));
      return '﻿' + (head.length ? head.join('\r\n') + '\r\n\r\n' : '') + [cols.map((c) => e(headOf(c))).join(',')].concat(rows.map((r) => cols.map((c) => e(exportValue(r[c.k], c.type))).join(','))).join('\r\n') + '\r\n';
    }
    /* minimal XLSX (Office Open XML in a stored zip): one sheet, numbers as numbers, text as inline strings */
    const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
    const crc32 = (u) => { let c = 0xffffffff; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const utf8 = (s) => { const out = []; for (const ch of String(s)) { let cp = ch.codePointAt(0); if (cp < 0x80) out.push(cp); else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63)); else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63)); else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63)); } return Uint8Array.from(out); };
    function zip(files) {
      const parts = [], central = []; let off = 0;
      const u16 = (n) => [n & 255, (n >>> 8) & 255], u32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
      files.forEach((f) => {
        const name = utf8(f.name), data = utf8(f.data), c = crc32(data);
        const local = [].concat(u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(c), u32(data.length), u32(data.length), u16(name.length), u16(0));
        parts.push(Uint8Array.from(local), name, data);
        central.push(Uint8Array.from([].concat(u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(c), u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(off))), name);
        off += local.length + name.length + data.length;
      });
      const csize = central.reduce((a, x) => a + x.length, 0);
      const end = Uint8Array.from([].concat(u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(csize), u32(off), u16(0)));
      const all = parts.concat(central, [end]); const len = all.reduce((a, x) => a + x.length, 0); const out = new Uint8Array(len); let p = 0; all.forEach((x) => { out.set(x, p); p += x.length; });
      return out;
    }
    function xlsx(sheet, cols, rows, meta) {
      const x = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
      const ref = (ci, ri) => { let s = '', n = ci + 1; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s + (ri + 1); };
      const cell = (v, ci, ri) => (typeof v === 'number' && isFinite(v) ? `<c r="${ref(ci, ri)}"><v>${v}</v></c>` : `<c r="${ref(ci, ri)}" t="inlineStr"><is><t xml:space="preserve">${x(v == null ? '' : v)}</t></is></c>`);
      const sheetXml = (grid) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${grid.map((row, ri) => `<row r="${ri + 1}">${row.map((v, ci) => cell(v, ci, ri)).join('')}</row>`).join('')}</sheetData></worksheet>`;
      const sd = [cols.map((c) => headOf(c))].concat(rows.map((r) => cols.map((c) => exportValue(r[c.k], c.type))));
      const name = x(String(sheet || 'Report').replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Report');
      const sheets = [{ name, xml: sheetXml(sd) }]; if (meta && meta.length) sheets.push({ name: 'About this export', xml: sheetXml(meta.map((m) => [m[0], m[1] == null ? '' : m[1]])) });
      return zip([
        { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' + sheets.map((sh, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>' },
        { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
        { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sh, i) => `<sheet name="${sh.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
        { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((sh, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') + '</Relationships>' },
      ].concat(sheets.map((sh, i) => ({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: sh.xml }))));
    }
    /* scenario estimate (r7): Estimated additional clicks at target CTR = max(0, impressions x target CTR - clicks),
       rounded to whole clicks. CTR values are fractions (0.05 = 5%). override = a user-set target for every row; otherwise
       each row keeps the benchmark it was given (tgt0) and the reason for it (tgtb0). Rows without a target stay N/A. */
    function estimate(rows, override) {
      const ov = typeof override === 'number' && isFinite(override) && override >= 0 && override <= 1 ? override : null;
      return rows.map((r) => {
        const t = ov != null ? ov : r.tgt0 == null ? null : r.tgt0; const o = Object.assign({}, r);
        o.tgt = t; o.tgtb = ov != null ? 'User-set target CTR (' + (ov * 100).toFixed(2) + '%)' : r.tgtb0 || 'No target: too little data in this position band';
        o.gap = t == null || r.impressions == null ? null : Math.max(0, Math.round(r.impressions * t - (r.clicks || 0)));
        return o;
      });
    }
    /* site or one landing page: totals, daily rows and query rows from the embedded Search Console data */
    /* site or one landing page. Site: totals, daily rows and queries embedded in the report. Page (r7): the exact
       page-filtered result loaded on demand (PD[page]); status loading | missing | unavailable | failed | ok | empty |
       partial. Nothing for a page is derived from site-level rows. */
    function view(G, page, PD) {
      if (!G) return null;
      const dRow = (a) => ({ date: a[0], clicks: a[1], impressions: a[2], ctr: a[3], position: a[4] });
      const qRow = (a) => ({ query: a[0], clicks: a[1], impressions: a[2], ctr: a[3], position: a[4] });
      if (!page) return { scope: 'site', page: null, status: 'ok', totals: G.site.totals, daily: (G.site.daily || []).map(dRow), queries: G.site.queries ? G.site.queries.map(qRow) : null, meta: G.site.meta || null };
      const d = PD && PD[page];
      if (!d) return { scope: 'page', page, status: 'missing', totals: null, daily: [], queries: null, meta: null };
      if (!['ok', 'empty', 'partial'].includes(d.status)) return { scope: 'page', page, status: d.status, why: d.why || null, totals: null, daily: [], queries: null, meta: null };
      const t = d.totals;
      return { scope: 'page', page, status: d.status, why: d.why || null, totals: t ? { clicks: t[0], impressions: t[1], ctr: t[2], position: t[3] } : null, daily: (d.daily || []).map(dRow), queries: d.queries ? d.queries.map(qRow) : null, meta: d.meta || null };
    }
    function tableHtml(id, def, rows, st) {
      st = st || {}; const sk = st.sort ? st.sort.k : def.sort && def.sort.k, sd = st.sort ? st.sort.dir : def.sort && def.sort.dir;
      const lim = def.show || 200;
      if (!rows.length) return `<p class="nd" role="status">No Data${def.empty ? ': ' + esc(def.empty) : ' for the selected filters.'}</p>`;
      const th = def.cols.map((c) => `<th scope="col"${c.type !== 'text' && c.type !== 'url' ? ' class="r"' : ''} aria-sort="${sk === c.k ? (sd === 'asc' ? 'ascending' : 'descending') : 'none'}"><button type="button" class="ks" data-ksort="${esc(id)}" data-k="${esc(c.k)}">${esc(c.h)}${c.src ? ' <span class="src">' + esc(c.src) + '</span>' : ''}${sk === c.k ? (sd === 'asc' ? ' ▲' : ' ▼') : ''}</button></th>`).join('');
      const td = (c, r) => { const v = r[c.k]; const cls = c.type !== 'text' && c.type !== 'url' ? ' class="r"' : ''; const shown = c.type === 'url' && v ? `<code style="white-space:normal">${esc(v)}</code>` : esc(fmt(v, c.type)); return `<td${cls}${v == null || v === '' ? ' data-na="1"' : ''}>${shown}${c.flag && r[c.flag] ? ' <span class="tag">' + esc(r[c.flag]) + '</span>' : ''}</td>`; };
      return `<div style="overflow-x:auto"><table><thead><tr>${th}</tr></thead><tbody>${rows.slice(0, lim).map((r) => `<tr>${def.cols.map((c) => td(c, r)).join('')}</tr>`).join('')}</tbody></table></div><p class="muted small" data-kcount="${esc(id)}">${rows.length > lim ? 'Showing the first ' + lim + ' of ' + rows.length.toLocaleString('en-US') + ' rows. ' : rows.length.toLocaleString('en-US') + ' row' + (rows.length === 1 ? '' : 's') + '. '}Downloads contain all ${rows.length.toLocaleString('en-US')} rows that match the current filters, in this order.</p>`;
    }
    /* line chart with a left and a right axis; inverted right axis for average position (1 = top) */
    function chartHtml(o) {
      const S = o.series.filter((s) => s.pts.some((p) => p.y != null));
      if (!o.dates.length || !S.length) return `<p class="nd" role="status">No Data for the selected filters.</p>`;
      const W = 760, H = 250, L = 56, R = 56, T = 16, B = 34, iw = W - L - R, ih = H - T - B, n = o.dates.length;
      const X = (i) => L + (n === 1 ? iw / 2 : (i * iw) / (n - 1));
      const ax = {};
      ['l', 'r'].forEach((side) => {
        const vals = []; S.filter((s) => s.axis === side).forEach((s) => s.pts.forEach((p) => { if (p.y != null) vals.push(p.y); }));
        if (!vals.length) return; let lo = Math.min(...vals), hi = Math.max(...vals); const inv = side === 'r' && o.invertRight;
        if (!inv) lo = 0; if (hi === lo) hi = lo + 1; const pad = inv ? (hi - lo) * 0.08 : 0; lo = inv ? Math.max(0, lo - pad) : lo; hi += inv ? pad : (hi - lo) * 0.08; if (!inv && S.find((s) => s.axis === side).fmt === 'int') hi = Math.ceil(hi / 4) * 4;
        ax[side] = { lo, hi, inv, Y: (v) => T + (inv ? ((v - lo) / (hi - lo)) * ih : ih - ((v - lo) / (hi - lo)) * ih), fmt: S.find((s) => s.axis === side).fmt };
      });
      const grid = []; for (let g = 0; g <= 4; g++) { const y = T + (g * ih) / 4; grid.push(`<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" stroke="#e3ddd2"/>`); ['l', 'r'].forEach((side) => { const a = ax[side]; if (!a) return; const v = a.inv ? a.lo + ((a.hi - a.lo) * g) / 4 : a.hi - ((a.hi - a.lo) * g) / 4; grid.push(`<text x="${side === 'l' ? L - 6 : W - R + 6}" y="${y + 4}" font-size="10" fill="#5d6576" text-anchor="${side === 'l' ? 'end' : 'start'}">${esc(fmt(v, a.fmt === 'int' ? 'num' : a.fmt))}</text>`); }); }
      const step = Math.max(1, Math.ceil(n / 8)); const xl = []; for (let i = 0; i < n; i += step) xl.push(`<text x="${X(i)}" y="${H - 12}" font-size="10" fill="#5d6576" text-anchor="middle">${esc(o.dates[i].slice(5))}</text>`);
      const lines = S.map((s) => { const a = ax[s.axis]; let d = '', pen = false; s.pts.forEach((p, i) => { if (p.y == null) { pen = false; return; } d += (pen ? 'L' : 'M') + X(i).toFixed(1) + ' ' + a.Y(p.y).toFixed(1) + ' '; pen = true; }); const dots = n <= 120 ? s.pts.map((p, i) => (p.y == null ? '' : `<circle cx="${X(i).toFixed(1)}" cy="${a.Y(p.y).toFixed(1)}" r="${n > 45 ? 2 : 3}" fill="${s.color}"><title>${esc(o.dates[i] + ' · ' + s.name + ': ' + fmt(p.y, s.fmt === 'int' ? 'num' : s.fmt))}</title></circle>`)).join('') : ''; return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2"${s.dash ? ' stroke-dasharray="5 4"' : ''}/>${dots}`; }).join('');
      const leg = S.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)} (${s.axis === 'l' ? 'left' : 'right'} axis${s.axis === 'r' && o.invertRight ? ', 1 = top' : ''})</span>`).join('');
      return `<div class="kleg">${leg}</div><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.title)}" style="width:100%;height:auto"><title>${esc(o.title)}</title>${grid.join('')}${xl.join('')}${lines}</svg>`;
    }
    return { fmt, filterRows, sortRows, csv, xlsx, crc32, view, estimate, tableHtml, chartHtml, esc, headOf, exportValue };
  }
  function KIT() {
    if (typeof document === 'undefined' || typeof window === 'undefined' || window.__evrKit) return;
    const el = document.getElementById('evr-data'); if (!el) return;
    let D; try { D = JSON.parse(el.textContent); } catch (e) { return; }
    window.__evrKit = true;
    const C = KITCORE(); const st = {}; let page = ''; let target = null; const PD = D.pageData || {};
    const inFrame = (() => { try { return window.parent && window.parent !== window; } catch (e) { return false; } })();
    const q = (s) => Array.prototype.slice.call(document.querySelectorAll(s));
    const cur = () => C.view(D.gsc, page, PD);
    const rowsOf = (id) => { const def = D.tables[id]; if (!def) return []; let rows = def.rows; if (def.dynamic === 'queries') { const v = cur(); rows = (v && v.queries) || []; } if (def.est) rows = C.estimate(rows, target); const s = st[id] || {}; rows = C.filterRows(rows, def.cols, s); const so = s.sort || def.sort; return so ? C.sortRows(rows, so.k, so.dir) : rows; };
    const compOf = (id) => { const def = D.tables[id]; if (def.dynamic) { const v = cur(); return v && v.meta ? v.meta.label : v && v.status !== 'ok' ? statusText(v) : (D.gsc && D.gsc.site.meta ? D.gsc.site.meta.label : ''); } return def.complete || ''; };
    const drawTable = (id) => { const box = document.querySelector('[data-kt="' + id + '"]'); if (box) { const def = D.tables[id]; const v = def.dynamic ? cur() : null; box.innerHTML = v && v.scope === 'page' && !['ok', 'empty', 'partial'].includes(v.status) ? '<p class="nd" role="status">' + C.esc(statusText(v)) + '</p>' : C.tableHtml(id, def, rowsOf(id), st[id]); } q('[data-kcomp="' + id + '"]').forEach((n) => (n.textContent = compOf(id))); };
    const fmtT = (v, k) => C.fmt(v, k === 'ctr' ? 'pct' : k === 'position' ? 'pos' : 'int');
    function statusText(v) {
      if (v.status === 'loading') return 'Loading exact Search Console data for this landing page…';
      if (v.status === 'missing' || v.status === 'unavailable') return v.why || 'Exact data for this landing page was not loaded before this file was downloaded. Open the report in the dashboard to load it.';
      if (v.status === 'failed') return 'Search Console data for this landing page could not be loaded: ' + (v.why || 'unknown error');
      return v.why || '';
    }
    function drawView() {
      if (!D.gsc) return; const v = cur(); const ready = ['ok', 'empty', 'partial'].includes(v.status);
      q('[data-kv]').forEach((n) => { const k = n.getAttribute('data-kv'); n.textContent = ready && v.totals ? fmtT(v.totals[k], k) : v.status === 'loading' ? 'Loading…' : ready ? 'No Data' : 'Not available'; });
      q('[data-kscope]').forEach((n) => { n.textContent = page ? 'Landing page: ' + page : (D.gsc.site.scope || 'Whole website (no landing-page filter)'); });
      q('[data-kpagemsg]').forEach((n) => { n.textContent = page ? (ready ? (v.status === 'empty' ? 'No Search Console data for this exact URL with these settings.' : v.status === 'partial' ? 'Loaded, but incomplete: ' + (v.meta ? v.meta.label : '') : 'Exact page-filtered data loaded.') : statusText(v)) : ''; });
      q('[data-kcompv]').forEach((n) => { n.textContent = v.meta ? v.meta.label : !page && D.gsc.site.meta ? D.gsc.site.meta.label : ''; });
      const dates = v.daily.map((r) => r.date);
      q('[data-kc]').forEach((n) => { const kind = n.getAttribute('data-kc'); if (!ready) { n.innerHTML = '<p class="nd" role="status">' + C.esc(statusText(v)) + '</p>'; return; } const ser = (kind === 'trend' ? [{ m: 'clicks', name: 'Clicks', axis: 'l', color: '#2f5d9e', fmt: 'int', pts: v.daily.map((r) => ({ y: r.clicks })) }, { m: 'impressions', name: 'Impressions', axis: 'r', color: '#c07a2c', fmt: 'int', dash: 1, pts: v.daily.map((r) => ({ y: r.impressions })) }] : [{ m: 'ctr', name: 'CTR', axis: 'l', color: '#3f8a6b', fmt: 'pct', pts: v.daily.map((r) => ({ y: r.ctr })) }, { m: 'position', name: 'Average position', axis: 'r', color: '#8a5aa8', fmt: 'pos', dash: 1, pts: v.daily.map((r) => ({ y: r.position })) }]).filter((s) => !(D.gm || []).length || D.gm.includes(s.m)); n.innerHTML = C.chartHtml({ title: n.getAttribute('data-title') || kind, dates, series: ser, invertRight: kind !== 'trend' }); });
      Object.keys(D.tables).forEach((id) => { if (D.tables[id].dynamic) drawTable(id); });
    }
    /* landing page picker: search every page Search Console listed for the period (not only the first options), or
       enter an exact URL that is not listed. The selected page is loaded with an exact page filter by the dashboard. */
    const allPages = (D.gsc && D.gsc.pages) || [];
    function fillPages(term) {
      const t = String(term || '').trim().toLowerCase(); const hits = t ? allPages.filter((u) => u.toLowerCase().includes(t)) : allPages; const LIM = 100;
      q('select[data-kpage]').forEach((s) => { s.innerHTML = '<option value="">All pages (whole website)</option>' + hits.slice(0, LIM).map((u) => '<option value="' + C.esc(u) + '"' + (u === page ? ' selected' : '') + '>' + C.esc(u) + '</option>').join('') + (page && !hits.slice(0, LIM).includes(page) ? '<option value="' + C.esc(page) + '" selected>' + C.esc(page) + '</option>' : ''); });
      q('[data-kpagecount]').forEach((n) => { n.textContent = (t ? hits.length.toLocaleString('en-US') + ' of ' : '') + allPages.length.toLocaleString('en-US') + ' pages' + (hits.length > LIM ? '; showing the first ' + LIM + ' by impressions — type more of the URL to narrow the list' : '') + (D.gsc && D.gsc.pagesNote ? '. ' + D.gsc.pagesNote : ''); });
    }
    function setPage(p) {
      page = String(p || '').trim();
      if (page && (!PD[page] || ['unavailable', 'failed'].includes(PD[page].status))) {
        if (inFrame) { PD[page] = { status: 'loading' }; window.parent.postMessage({ type: 'evr-page', rid: D.rid, page }, '*'); }
        else PD[page] = { status: 'unavailable' };
      }
      fillPages((document.querySelector('[data-kpageq]') || {}).value || ''); drawView();
    }
    window.addEventListener('message', (e) => {
      const d = e.data; if (!d || d.type !== 'evr-pagedata' || d.rid !== D.rid || e.source !== window.parent) return;
      PD[d.page] = d.data || { status: 'failed', why: 'no data returned' }; if (d.page === page) drawView();
    });
    function setTarget(v) {
      const n = v === '' || v == null ? null : Number(v); target = n != null && isFinite(n) && n >= 0 && n <= 100 ? n / 100 : null;
      q('[data-ktarget]').forEach((i) => { if (document.activeElement !== i) i.value = target == null ? '' : String(Math.round(target * 10000) / 100); });
      q('[data-ktargetlbl]').forEach((n) => { n.textContent = target == null ? 'Target CTR: each row’s position-band benchmark (see the Target CTR basis column).' : 'Target CTR: ' + (target * 100).toFixed(2) + '% for every row (user-set). This changes only the estimate, never the measured metrics.'; });
      Object.keys(D.tables).forEach((id) => { if (D.tables[id].est) drawTable(id); });
    }
    /** what travels with an export: scope, period and filters, sort, completeness and estimate definitions */
    function metaOf(id, rows) {
      const def = D.tables[id]; const s = st[id] || {}; const so = s.sort || def.sort; const m = [];
      m.push(['Report', D.title || D.file || 'report']); m.push(['Table', def.title || id]); m.push(['Report id', D.rid || '']);
      m.push(['Period and filters', D.scopeLabel || D.period]);
      if (def.dynamic) m.push(['Landing page', page ? page + ' (exact page filter)' : 'All pages (whole website)']);
      m.push(['Rows in this export', String(rows.length)]);
      m.push(['Sorted by', so ? (def.cols.find((c) => c.k === so.k) || { h: so.k }).h + (so.dir === 'asc' ? ' ascending' : ' descending') : 'as shown']);
      const rng = s.range ? Object.keys(s.range).filter((k) => s.range[k].min || s.range[k].max).map((k) => (def.cols.find((c) => c.k === k) || { h: k }).h + ' ' + (s.range[k].min ? '≥ ' + s.range[k].min : '') + (s.range[k].max ? ' ≤ ' + s.range[k].max : '')) : [];
      m.push(['Row filters', [s.q ? 'text contains "' + s.q + '"' : '', rng.join('; ')].filter(Boolean).join('; ') || 'none']);
      m.push(['Completeness', compOf(id) || 'not stated']);
      if (def.est) { m.push(['Estimate', 'Estimated additional clicks at target CTR = max(0, impressions × target CTR − clicks), rounded to whole clicks. A scenario, not measured traffic and not a forecast or guarantee.']); m.push(['Target CTR', target == null ? (def.est.basis || 'position-band benchmark per row') : (target * 100).toFixed(2) + '% for every row (user-set)']); if (def.est.assumptions) m.push(['Assumptions and limits', def.est.assumptions]); }
      if (def.metaNote) m.push(['Notes', def.metaNote]);
      return m;
    }
    const download = (id, fmt) => {
      const def = D.tables[id]; const rows = rowsOf(id); const base = (D.file || 'report').replace(/\.html?$/i, '') + '-' + id + (page && def.dynamic ? '-filtered' : '');
      const meta = metaOf(id, rows);
      const blob = fmt === 'xlsx' ? new Blob([C.xlsx(def.title || id, def.cols, rows, meta)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) : new Blob([C.csv(def.cols, rows, meta)], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = base + '.' + fmt; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      window.__evrLastDownload = { id, fmt, rows: rows.length, name: a.download, meta };
    };
    document.addEventListener('click', (e) => {
      const t = e.target.closest ? e.target.closest('[data-ksort],[data-kdl],[data-krun],[data-kclear],[data-kpagego],[data-ktreset]') : null; if (!t) return;
      if (t.hasAttribute('data-ksort')) { const id = t.getAttribute('data-ksort'), k = t.getAttribute('data-k'); const s = (st[id] = st[id] || {}); const c0 = s.sort || D.tables[id].sort || {}; const col = D.tables[id].cols.find((c) => c.k === k); s.sort = { k, dir: c0.k === k && c0.dir === 'desc' ? 'asc' : c0.k === k ? 'desc' : col.type === 'text' || col.type === 'url' ? 'asc' : 'desc' }; drawTable(id); }
      else if (t.hasAttribute('data-kdl')) download(t.getAttribute('data-kdl'), t.getAttribute('data-fmt') === 'xlsx' ? 'xlsx' : 'csv');
      else if (t.hasAttribute('data-kclear')) { q('[data-kpageq]').forEach((i) => (i.value = '')); setPage(''); }
      else if (t.hasAttribute('data-kpagego')) { const v = ((document.querySelector('[data-kpageq]') || {}).value || '').trim(); if (!/^https?:\/\/\S+$/i.test(v)) { q('[data-kpagemsg]').forEach((n) => (n.textContent = 'Enter the full URL of the landing page, starting with https://')); return; } setPage(v); }
      else if (t.hasAttribute('data-ktreset')) setTarget('');
      else if (t.hasAttribute('data-krun')) {
        const val = (s) => { const n = document.querySelector(s); return n ? n.value : ''; };
        const req = { type: 'evr-rerun', rid: D.rid, start: val('[data-kctl="start"]'), end: val('[data-kctl="end"]'), country: val('[data-kctl="country"]'), searchType: val('[data-kctl="type"]') };
        const out = document.querySelector('[data-krunmsg]');
        if (inFrame) { window.parent.postMessage(req, '*'); if (out) out.textContent = 'Re-running the report in the dashboard with these settings…'; }
        else if (out) out.textContent = 'This downloaded file is fixed to ' + D.period + '. Open the report in the dashboard to change the dates, country or search type, then download it again.';
      }
    });
    document.addEventListener('input', (e) => {
      const t = e.target; if (!t || !t.getAttribute) return;
      if (t.hasAttribute('data-kq')) { const id = t.getAttribute('data-kq'); (st[id] = st[id] || {}).q = t.value; drawTable(id); }
      else if (t.hasAttribute('data-kpageq')) fillPages(t.value);
      else if (t.hasAttribute('data-ktarget')) setTarget(t.value);
      else if (t.hasAttribute('data-kmin') || t.hasAttribute('data-kmax')) { const id = t.getAttribute('data-kt2'), k = t.getAttribute('data-kmin') || t.getAttribute('data-kmax'); const s = (st[id] = st[id] || {}); s.range = s.range || {}; s.range[k] = s.range[k] || {}; s.range[k][t.hasAttribute('data-kmin') ? 'min' : 'max'] = t.value; drawTable(id); }
    });
    document.addEventListener('change', (e) => { const t = e.target; if (t && t.hasAttribute && t.hasAttribute('data-kpage')) setPage(t.value); });
    q('[data-kjs]').forEach((n) => (n.hidden = false)); q('[data-knojs]').forEach((n) => (n.hidden = true));
    if (allPages.length) fillPages('');
    Object.keys(D.tables).forEach((id) => { if (D.tables[id].est) drawTable(id); });
    window.__evrKitApi = { setPage, setTarget, rows: rowsOf, state: st, view: cur, pageData: PD, meta: metaOf };
  }
  /** Source of the kit, embedded in report pages so they work offline (the dashboard preview also loads /rcore.js). */
  const kitSource = () => '(function(){' + KITCORE.toString() + '\n' + KIT.toString() + '\nKIT();})();';
  if (typeof document !== 'undefined' && typeof window !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', KIT); else KIT(); }

  return { EVENT_MODES, planCoverage, pagePathOf, describeFilters, diffSpecs, diffText, rangeLbl, DEVICES, GSC_LIMITS, tableMeta, completeness, needsGa4, needsGsc, KITCORE, KIT, kitSource, FEATURES, SEARCH_TYPES, MAPPING_VERSION, GA4_METRICS, GA4_DIMS, GSC_METRICS, GSC_DIMS, CHANNELS, SECTIONS, GSC_SECTIONS, RATE_BASIS, GSC_TZ, validateSpec, resolveFollowUp, periodsOf, plan, planGA4, planGSC, mapGA4, mapGSC, assemble, checkPlan, validateReport, factAt, checkNarrative, checkNarrativeFacts, checkClaims, factsOf, fmtFact, evidence, agentQuerySpec, classifyIntent, quickIntent, formatOf, cacheKeyParts, sanitize, stable, pct, fmtPct, change, shortfall, needsGsc, rootOf, nDays, days, addDay, shiftBack, validRange };
});
