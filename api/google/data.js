// POST {kind, id, start, end} → first-party rows from the Google APIs, using the signed-in user's own access.
//   kind "ga4":  daily Organic Search sessions, key events and revenue (GA4 Data API runReport)
//   kind "gsc":  daily clicks, impressions, CTR, position (Search Console searchAnalytics)
//   kind "ga4ch": all traffic per session default channel group (sessions, active/new users, engaged sessions, key events, revenue, engagement time)
//   kind "ga4ev": event count + key events per channel × event name
//   kind "gscq": query × page totals for the range (top 5,000 rows)
//   kind "ga4perf": the same, for several ranges at once (current week, comparison, trend weeks) plus organic landing pages
//     with each event attributed to the session's landing page (added 2026-10-29)
//   kind "ga4evd": exact-event report (added 2026-10-28): one channel's sessions (queried on their own, no event filter)
//     and the eventCount of each exactly named event, as range totals and per day, plus the property's reporting time zone
//   kind "ga4evlist": event names recorded in the last 90 days (all channels) plus the property's time zone and today (added 2026-10-29)
//   kind "ga4spec": report built from a validated report spec: several ranges, optional channel(s), exact events, extra
//     session metrics and up to 3 breakdown dimensions, each event attributed to the breakdown row (added 2026-10-29)
//   kinds "gscr", "gscsm", "gscinsp", "ga4r", "psi": Google-first panels, handled in ../_gx.js (added 2026-10-21)
//   kind "report": validated report spec -> controlled GA4 + Search Console query plan -> canonical dataset with
//     diagnostics and a request id (../_report.js, ../_rcore.js; added 2026-10-30). Chat reports use only this kind.
const G = require('../_google');
const GX = require('../_gx');
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const bad = (m) => { const e = new Error(m); e.status = 400; return e; };
const SINGLE = ['ga4', 'gsc', 'ga4ch', 'ga4ev', 'gscq', 'gscqq', 'ga4evd'];
/** Field-level problems with a single-range request ({kind, id, start, end}); [] when it is valid. */
function requestIssues(b) {
  if (!b || typeof b !== 'object') return ['body: expected a JSON object {kind, id, start, end}'];
  const out = [];
  if (!SINGLE.includes(b.kind)) out.push('kind: ' + (b.kind == null ? 'missing' : '"' + String(b.kind).slice(0, 30) + '" is not supported') + ' (expected one of ' + SINGLE.concat(['report', 'ga4perf', 'ga4spec', 'ga4evlist']).join(', ') + ', or a Google-first kind)');
  if (b.id == null || b.id === '') out.push('id: missing (a GA4 property such as properties/123456789, or a Search Console site)');
  ['start', 'end'].forEach((k) => { if (b[k] == null || b[k] === '') out.push(k + ': missing (expected YYYY-MM-DD)'); else if (!DATE.test(b[k]) || isNaN(Date.parse(b[k]))) out.push(k + ': "' + String(b[k]).slice(0, 30) + '" is not a YYYY-MM-DD date'); });
  if (!out.some((x) => /^(start|end):/.test(x)) && b.start > b.end) out.push('start: ' + b.start + ' is after end ' + b.end);
  return out;
}
function rangeIssues(r) {
  if (!Array.isArray(r) || !r.length) return ['ranges: missing (expected 1–10 {start, end} objects with YYYY-MM-DD dates)'];
  const out = []; r.slice(0, 10).forEach((x, i) => ['start', 'end'].forEach((k) => { const v = x && x[k]; if (v == null || v === '') out.push('ranges[' + i + '].' + k + ': missing'); else if (!DATE.test(v)) out.push('ranges[' + i + '].' + k + ': "' + String(v).slice(0, 30) + '" is not a YYYY-MM-DD date'); }));
  return out;
}
const invalid = (b, issues) => { const e = bad('Invalid ' + (b && b.kind ? '"' + String(b.kind).slice(0, 30) + '" ' : '') + 'request: ' + issues.join('; ') + '.'); e.code = 'invalid_request'; e.fields = issues; return e; };
module.exports = require('../_audit').wrap(G.withGoogle(async (req, at, tok, login) => {
  if (req.method !== 'POST') throw Object.assign(new Error('Use POST'), { status: 405 });
  let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = null; } }
  if (b && b.kind === 'report') return require('../_report').run(b, at, tok, login);
  if (b && GX.KINDS.includes(b.kind)) return GX.handle(b, at);
  if (b && b.kind === 'ga4evlist') return ga4evlist(b, at);
  // kinds that take a list of ranges are dispatched before the single-range check (until r6 that check ran first,
  // so ga4perf / ga4spec requests always failed with the generic "Expected {kind, id, start, end}" message)
  if (b && b.kind === 'ga4perf') return ga4perf(b, at);
  if (b && b.kind === 'ga4spec') { const r = rangeIssues(b.ranges); if (r.length) throw invalid(b, r); return ga4spec(b, at); }
  const issues = requestIssues(b); if (issues.length) throw invalid(b, issues);
  if ((Date.parse(b.end) - Date.parse(b.start)) / 864e5 > 550) throw bad('Date range is limited to 550 days');
  if (b.kind === 'ga4') {
    if (!/^properties\/\d+$/.test(String(b.id))) throw bad('GA4 property must look like properties/123456789');
    const body = {
      dateRanges: [{ startDate: b.start, endDate: b.end }], dimensions: [{ name: 'date' }],
      metrics: [{ name: 'sessions' }, { name: 'keyEvents' }, { name: 'totalRevenue' }],
      dimensionFilter: { filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { matchType: 'EXACT', value: 'Organic Search' } } },
      limit: 1000, keepEmptyRows: true,
    };
    const j = await G.gapi(at, G.URLS.data + '/' + b.id + ':runReport', body);
    const rows = (j.rows || []).map((r) => {
      const d = r.dimensionValues[0].value, v = r.metricValues.map((x) => Number(x.value));
      return { date: d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8), sessions: v[0], key_events: v[1], revenue: v[2] };
    }).sort((x, y) => (x.date < y.date ? -1 : 1));
    return { rows, source: 'GA4 Data API', filter: 'Session default channel group = Organic Search', retrievedAt: new Date().toISOString() };
  }
  if (b.kind === 'ga4evd') return ga4evd(b, at);
  if (b.kind === 'ga4ch' || b.kind === 'ga4ev') {
    // ga4ch: one row per channel for the whole range (users are not additive across days, so no date dimension)
    // ga4ev: event count and key events per channel × event name (used for form-fill style conversion metrics)
    if (!/^properties\/\d+$/.test(String(b.id))) throw bad('GA4 property must look like properties/123456789');
    const dim = b.dim === 'primary' ? 'sessionPrimaryChannelGroup' : 'sessionDefaultChannelGroup';
    const body = b.kind === 'ga4ch'
      ? { dateRanges: [{ startDate: b.start, endDate: b.end }], dimensions: [{ name: dim }],
        metrics: [{ name: 'sessions' }, { name: 'activeUsers' }, { name: 'newUsers' }, { name: 'engagedSessions' }, { name: 'keyEvents' }, { name: 'totalRevenue' }, { name: 'userEngagementDuration' }], limit: 500 }
      : { dateRanges: [{ startDate: b.start, endDate: b.end }], dimensions: [{ name: dim }, { name: 'eventName' }],
        metrics: [{ name: 'eventCount' }, { name: 'keyEvents' }], limit: 10000 };
    const j = await G.gapi(at, G.URLS.data + '/' + b.id + ':runReport', body);
    const rows = (j.rows || []).map((r) => {
      const v = r.metricValues.map((x) => Number(x.value)), ch = r.dimensionValues[0].value || '(not set)';
      return b.kind === 'ga4ch'
        ? { channel: ch, sessions: v[0], users: v[1], new_users: v[2], engaged: v[3], key_events: v[4], revenue: v[5], engagement_sec: v[6] }
        : { channel: ch, event: r.dimensionValues[1].value, count: v[0], key_events: v[1] };
    });
    return { rows, cut: rows.length >= body.limit, source: 'GA4 Data API', dimension: dim, retrievedAt: new Date().toISOString() };
  }
  if (b.kind === 'gscqq') {
    // one row per query for the whole range (up to 25,000), used for keyword counts
    const site = String(b.id || '');
    if (!/^(sc-domain:[a-z0-9.-]+|https?:\/\/\S+)$/i.test(site) || site.length > 300) throw bad('Search Console property must be sc-domain:example.com or a URL prefix');
    const j = await G.gapi(at, G.URLS.gsc + '/sites/' + encodeURIComponent(site) + '/searchAnalytics/query', { startDate: b.start, endDate: b.end, dimensions: ['query'], rowLimit: 25000, type: 'web' });
    const rows = (j.rows || []).map((r) => ({ query: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: r.position }));
    return { rows, cut: rows.length >= 25000, source: 'Search Console API', retrievedAt: new Date().toISOString() };
  }
  if (b.kind === 'gsc' || b.kind === 'gscq') {
    const site = String(b.id || '');
    if (!/^(sc-domain:[a-z0-9.-]+|https?:\/\/\S+)$/i.test(site) || site.length > 300) throw bad('Search Console property must be sc-domain:example.com or a URL prefix');
    const body = b.kind === 'gsc'
      ? { startDate: b.start, endDate: b.end, dimensions: ['date'], rowLimit: 1000, type: 'web' }
      : { startDate: b.start, endDate: b.end, dimensions: ['query', 'page'], rowLimit: 5000, type: 'web' };
    const j = await G.gapi(at, G.URLS.gsc + '/sites/' + encodeURIComponent(site) + '/searchAnalytics/query', body);
    const rows = (j.rows || []).map((r) => (b.kind === 'gsc'
      ? { date: r.keys[0], clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }
      : { query: r.keys[0], page: r.keys[1], clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }));
    return { rows, cut: rows.length >= body.rowLimit, source: 'Search Console API', retrievedAt: new Date().toISOString() };
  }
  throw bad('kind must be ga4, ga4ch, ga4ev, ga4evd, ga4perf, ga4spec, ga4evlist, gsc, gscq, gscqq, gscr, gscsm, gscinsp, ga4r or psi');
})); // wrap: the API tracker attributes the GA4 / GSC calls to this request

/* ---------- ga4evd: sessions and exact-name event counts, kept separate ---------- */
const CHANNELS = ['Organic Search', 'Paid Search', 'Direct', 'Referral', 'Organic Social', 'Paid Social', 'Email', 'Display', 'Affiliates', 'Organic Video', 'Paid Video', 'Organic Shopping', 'Paid Shopping', 'Paid Other', 'Cross-network', 'SMS', 'Mobile Push Notifications', 'Audio', 'AI Assistant', 'Unassigned'];
async function ga4evd(b, at) {
  if (!/^properties\/\d+$/.test(String(b.id))) throw bad('GA4 property must look like properties/123456789');
  const events = Array.isArray(b.events) ? [...new Set(b.events.map(String))] : [];
  if (!events.length || events.length > 10 || events.some((e) => !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(e))) throw bad('events must be 1–10 GA4 event names (letters, digits, underscores)');
  const channel = b.channel == null ? 'Organic Search' : String(b.channel);
  if (!CHANNELS.includes(channel)) throw bad('Unknown session default channel group: ' + channel);
  const range = [{ startDate: b.start, endDate: b.end }];
  const chF = { filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { matchType: 'EXACT', value: channel, caseSensitive: true } } };
  const evF = { filter: { fieldName: 'eventName', inListFilter: { values: events, caseSensitive: true } } };
  const both = { andGroup: { expressions: [chF, evF] } };
  const reqs = [
    { dateRanges: range, metrics: [{ name: 'sessions' }], dimensionFilter: chF, returnPropertyQuota: false }, // 0 total sessions (no event filter)
    { dateRanges: range, dimensions: [{ name: 'date' }], metrics: [{ name: 'sessions' }], dimensionFilter: chF, keepEmptyRows: true, limit: 1000 }, // 1 daily sessions
    { dateRanges: range, dimensions: [{ name: 'eventName' }], metrics: [{ name: 'eventCount' }], dimensionFilter: both, keepEmptyRows: true, limit: 100 }, // 2 event totals
    { dateRanges: range, dimensions: [{ name: 'date' }, { name: 'eventName' }], metrics: [{ name: 'eventCount' }], dimensionFilter: both, keepEmptyRows: true, limit: 10000 }, // 3 daily events
    { dateRanges: range, dimensions: [{ name: 'eventName' }], metrics: [{ name: 'eventCount' }], dimensionFilter: evF, keepEmptyRows: true, limit: 100 }, // 4 events, all channels (tracking check)
  ];
  const [batch, prop, any] = await Promise.all([
    G.gapi(at, G.URLS.data + '/' + b.id + ':batchRunReports', { requests: reqs }),
    G.gapi(at, G.URLS.admin + '/' + b.id).catch((e) => ({ error: e.message })),
    // days on which the property recorded any event at all: a day missing from the channel rows but present here is a true 0
    G.gapi(at, G.URLS.data + '/' + b.id + ':runReport', { dateRanges: range, dimensions: [{ name: 'date' }], metrics: [{ name: 'eventCount' }], limit: 1000 }).catch(() => null),
  ]);
  const R = batch.reports || [];
  const num = (r, i) => Number(r.metricValues[i].value) || 0;
  const iso = (d) => d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8);
  const flags = (r) => (r && r.metadata ? { thresholded: !!r.metadata.subjectToThresholding, otherRow: !!r.metadata.dataLossFromOtherRow, sampled: !!(r.metadata.samplingMetadatas && r.metadata.samplingMetadatas.length) } : {});
  const total = R[0] && R[0].rows && R[0].rows[0] ? num(R[0].rows[0], 0) : 0;
  const daily = ((R[1] && R[1].rows) || []).map((r) => ({ date: iso(r.dimensionValues[0].value), sessions: num(r, 0) }));
  const seen = new Set(daily.map((d) => d.date));
  const live = any ? ((any.rows || []).filter((r) => num(r, 0) > 0).map((r) => iso(r.dimensionValues[0].value))) : [];
  live.forEach((d) => { if (!seen.has(d)) { daily.push({ date: d, sessions: 0 }); seen.add(d); } });
  daily.sort((x, y) => (x.date < y.date ? -1 : 1));
  const evTot = {}; events.forEach((e) => (evTot[e] = 0)); ((R[2] && R[2].rows) || []).forEach((r) => { const e = r.dimensionValues[0].value; if (e in evTot) evTot[e] += num(r, 0); });
  const evAll = {}; events.forEach((e) => (evAll[e] = 0)); ((R[4] && R[4].rows) || []).forEach((r) => { const e = r.dimensionValues[0].value; if (e in evAll) evAll[e] += num(r, 0); });
  const evDay = {}; ((R[3] && R[3].rows) || []).forEach((r) => { const d = iso(r.dimensionValues[0].value), e = r.dimensionValues[1].value; if (!events.includes(e)) return; (evDay[d] = evDay[d] || {})[e] = (evDay[d][e] || 0) + num(r, 0); });
  const tz = prop && !prop.error ? prop.timeZone || null : null;
  let today = null; try { today = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch (e) { today = null; }
  return {
    property: b.id, propertyName: prop && !prop.error ? prop.displayName || null : null, timeZone: tz, timeZoneError: prop && prop.error ? prop.error : null, propertyToday: today, daysWithAnyData: any ? live.length : null,
    channel, events, start: b.start, end: b.end,
    totals: { sessions: total, events: evTot }, eventsAllChannels: evAll,
    daily: daily.map((d) => Object.assign(d, { events: events.reduce((o, e) => ((o[e] = (evDay[d.date] && evDay[d.date][e]) || 0), o), {}) })),
    quality: { sessions: flags(R[0]), dailySessions: flags(R[1]), events: flags(R[2]), dailyEvents: flags(R[3]) },
    source: 'GA4 Data API (batchRunReports)', filter: 'Session default channel group = ' + channel, retrievedAt: new Date().toISOString(),
  };
}

/* ---------- ga4perf: several ranges, sessions and exact events kept separate, plus landing pages ---------- */
async function ga4perf(b, at) {
  if (!/^properties\/\d+$/.test(String(b.id))) throw bad('GA4 property must look like properties/123456789');
  const events = Array.isArray(b.events) ? [...new Set(b.events.map(String))] : [];
  if (!events.length || events.length > 10 || events.some((e) => !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(e))) throw bad('events must be 1–10 GA4 event names (letters, digits, underscores)');
  const channel = b.channel == null ? 'Organic Search' : String(b.channel);
  if (!CHANNELS.includes(channel)) throw bad('Unknown session default channel group: ' + channel);
  const ranges = Array.isArray(b.ranges) ? b.ranges.slice(0, 8) : [];
  if (!ranges.length || ranges.some((r) => !r || !DATE.test(r.start) || !DATE.test(r.end) || r.start > r.end || (Date.parse(r.end) - Date.parse(r.start)) / 864e5 > 400)) throw bad('ranges must be 1–8 {start, end} date ranges');
  const chF = { filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { matchType: 'EXACT', value: channel, caseSensitive: true } } };
  const evF = { filter: { fieldName: 'eventName', inListFilter: { values: events, caseSensitive: true } } };
  const both = { andGroup: { expressions: [chF, evF] } };
  const dr = (list, off) => list.map((r, i) => ({ startDate: r.start, endDate: r.end, name: 'r' + (off + i) }));
  const chunks = []; for (let i = 0; i < ranges.length; i += 4) chunks.push({ off: i, list: ranges.slice(i, i + 4) });
  const cur = ranges[0], two = ranges.slice(0, 2);
  const reqs = [];
  chunks.forEach((c) => { reqs.push({ tag: 'S', off: c.off, r: { dateRanges: dr(c.list, c.off), metrics: [{ name: 'sessions' }], dimensionFilter: chF } }); });
  chunks.forEach((c) => { reqs.push({ tag: 'E', off: c.off, r: { dateRanges: dr(c.list, c.off), dimensions: [{ name: 'eventName' }], metrics: [{ name: 'eventCount' }], dimensionFilter: both, limit: 100 } }); });
  reqs.push({ tag: 'A', r: { dateRanges: dr([cur], 0), dimensions: [{ name: 'eventName' }], metrics: [{ name: 'eventCount' }], dimensionFilter: evF, limit: 100 } });
  reqs.push({ tag: 'DS', r: { dateRanges: dr([cur], 0), dimensions: [{ name: 'date' }], metrics: [{ name: 'sessions' }], dimensionFilter: chF, keepEmptyRows: true, limit: 1000 } });
  reqs.push({ tag: 'DE', r: { dateRanges: dr([cur], 0), dimensions: [{ name: 'date' }, { name: 'eventName' }], metrics: [{ name: 'eventCount' }], dimensionFilter: both, limit: 10000 } });
  if (b.landing) {
    reqs.push({ tag: 'LS', r: { dateRanges: dr(two, 0), dimensions: [{ name: 'landingPage' }], metrics: [{ name: 'sessions' }], dimensionFilter: chF, orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 500 } });
    reqs.push({ tag: 'LE', r: { dateRanges: dr(two, 0), dimensions: [{ name: 'landingPage' }, { name: 'eventName' }], metrics: [{ name: 'eventCount' }], dimensionFilter: both, limit: 5000 } });
  }
  const batches = []; for (let i = 0; i < reqs.length; i += 5) batches.push(reqs.slice(i, i + 5));
  const [res, prop, any] = await Promise.all([
    Promise.all(batches.map((bt) => G.gapi(at, G.URLS.data + '/' + b.id + ':batchRunReports', { requests: bt.map((x) => x.r) }))),
    G.gapi(at, G.URLS.admin + '/' + b.id).catch((e) => ({ error: e.message })),
    G.gapi(at, G.URLS.data + '/' + b.id + ':runReport', { dateRanges: [{ startDate: ranges.reduce((a, r) => (r.start < a ? r.start : a), cur.start), endDate: ranges.reduce((a, r) => (r.end > a ? r.end : a), cur.end) }], dimensions: [{ name: 'date' }], metrics: [{ name: 'eventCount' }], limit: 1000 }).catch(() => null),
  ]);
  const rep = {}; batches.forEach((bt, i) => bt.forEach((x, k) => { (rep[x.tag] = rep[x.tag] || []).push({ off: x.off, r: (res[i].reports || [])[k] || {} }); }));
  const num = (r, i) => Number(r.metricValues[i].value) || 0;
  const iso = (d) => d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8);
  const dv = (r, name, hdr) => { const i = (hdr || []).findIndex((h) => h.name === name); return i >= 0 ? r.dimensionValues[i].value : null; };
  const quality = { thresholded: false, otherRow: false, sampled: false };
  Object.values(rep).forEach((l) => l.forEach((x) => { const m = x.r.metadata; if (m) { if (m.subjectToThresholding) quality.thresholded = true; if (m.dataLossFromOtherRow) quality.otherRow = true; if (m.samplingMetadatas && m.samplingMetadatas.length) quality.sampled = true; } }));
  const rIdx = (r, hdr, single) => { const v = dv(r, 'dateRange', hdr); return v ? +v.replace(/^r/, '') : single; };
  const out = ranges.map((r) => ({ start: r.start, end: r.end, sessions: 0, events: events.reduce((o, e) => ((o[e] = 0), o), {}) }));
  (rep.S || []).forEach((x) => { const h = x.r.dimensionHeaders; (x.r.rows || []).forEach((row) => { const i = rIdx(row, h, x.off); if (out[i]) out[i].sessions += num(row, 0); }); });
  (rep.E || []).forEach((x) => { const h = x.r.dimensionHeaders; (x.r.rows || []).forEach((row) => { const i = rIdx(row, h, x.off), e = dv(row, 'eventName', h); if (out[i] && e in out[i].events) out[i].events[e] += num(row, 0); }); });
  const evAll = events.reduce((o, e) => ((o[e] = 0), o), {}); ((rep.A && rep.A[0].r.rows) || []).forEach((row) => { const e = dv(row, 'eventName', rep.A[0].r.dimensionHeaders); if (e in evAll) evAll[e] += num(row, 0); });
  const daily = []; const dsH = rep.DS && rep.DS[0].r.dimensionHeaders; ((rep.DS && rep.DS[0].r.rows) || []).forEach((row) => daily.push({ date: iso(dv(row, 'date', dsH)), sessions: num(row, 0) }));
  const live = any ? (any.rows || []).filter((r) => num(r, 0) > 0).map((r) => iso(r.dimensionValues[0].value)) : null;
  const seen = new Set(daily.map((d) => d.date)); (live || []).forEach((d) => { if (d >= cur.start && d <= cur.end && !seen.has(d)) { daily.push({ date: d, sessions: 0 }); seen.add(d); } });
  daily.sort((x, y) => (x.date < y.date ? -1 : 1)); daily.forEach((d) => (d.events = events.reduce((o, e) => ((o[e] = 0), o), {})));
  const deH = rep.DE && rep.DE[0].r.dimensionHeaders; ((rep.DE && rep.DE[0].r.rows) || []).forEach((row) => { const d = iso(dv(row, 'date', deH)), e = dv(row, 'eventName', deH); const x = daily.find((y) => y.date === d); if (x && e in x.events) x.events[e] += num(row, 0); });
  let landing = null;
  if (b.landing) {
    const L = {}; const get = (pg) => (L[pg] = L[pg] || { page: pg, cur: { sessions: 0, events: events.reduce((o, e) => ((o[e] = 0), o), {}) }, prev: { sessions: 0, events: events.reduce((o, e) => ((o[e] = 0), o), {}) } });
    const lsH = rep.LS[0].r.dimensionHeaders, leH = rep.LE[0].r.dimensionHeaders, multi = two.length > 1;
    (rep.LS[0].r.rows || []).forEach((row) => { const i = multi ? rIdx(row, lsH, 0) : 0; get(dv(row, 'landingPage', lsH))[i ? 'prev' : 'cur'].sessions += num(row, 0); });
    (rep.LE[0].r.rows || []).forEach((row) => { const i = multi ? rIdx(row, leH, 0) : 0, e = dv(row, 'eventName', leH); const o = get(dv(row, 'landingPage', leH))[i ? 'prev' : 'cur']; if (e in o.events) o.events[e] += num(row, 0); });
    landing = { rows: Object.values(L), cut: (rep.LS[0].r.rows || []).length >= 500 };
  }
  const tz = prop && !prop.error ? prop.timeZone || null : null;
  let today = null; try { today = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch (e) { today = null; }
  return {
    property: b.id, propertyName: prop && !prop.error ? prop.displayName || null : null, timeZone: tz, timeZoneError: prop && prop.error ? prop.error : null, propertyToday: today,
    liveDays: live, channel, events, ranges: out, eventsAllChannels: evAll, daily, landing, quality,
    source: 'GA4 Data API (batchRunReports)', filter: 'Session default channel group = ' + channel, retrievedAt: new Date().toISOString(),
  };
}

/* ---------- property time zone + event names (for reading a request before running it) ---------- */
async function propMeta(at, id) {
  const prop = await G.gapi(at, G.URLS.admin + '/' + id).catch((e) => ({ error: e.message }));
  const tz = prop && !prop.error ? prop.timeZone || null : null;
  let today = null; try { today = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch (e) { today = null; }
  return { tz, today, name: prop && !prop.error ? prop.displayName || null : null, error: prop && prop.error ? prop.error : null };
}
async function ga4evlist(b, at) {
  if (!/^properties\/\d+$/.test(String(b.id))) throw bad('GA4 property must look like properties/123456789');
  const [meta, j] = await Promise.all([
    propMeta(at, b.id),
    G.gapi(at, G.URLS.data + '/' + b.id + ':runReport', { dateRanges: [{ startDate: '90daysAgo', endDate: 'yesterday' }], dimensions: [{ name: 'eventName' }], metrics: [{ name: 'eventCount' }, { name: 'keyEvents' }], orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }], limit: 300 }),
  ]);
  const events = (j.rows || []).map((r) => ({ name: r.dimensionValues[0].value, count: Number(r.metricValues[0].value) || 0, key: (Number(r.metricValues[1].value) || 0) > 0 }));
  let streams = null; try { const sj = await G.gapi(at, G.URLS.admin + '/' + b.id + '/dataStreams?pageSize=20'); streams = (sj.dataStreams || []).map((s) => s.webStreamData && String(s.webStreamData.defaultUri || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '')).filter(Boolean); } catch (e) { streams = null; }
  return { property: b.id, propertyName: meta.name, timeZone: meta.tz, timeZoneError: meta.error, propertyToday: meta.today, streams, events, window: 'last 90 days, all channels', retrievedAt: new Date().toISOString() };
}

/* ---------- ga4spec: the report spec, run as GA4 queries ---------- */
const SPEC_METRICS = ['totalUsers', 'newUsers', 'engagedSessions', 'engagementRate', 'bounceRate', 'averageSessionDuration', 'screenPageViews', 'keyEvents', 'totalRevenue', 'transactions', 'ecommercePurchases'];
const SPEC_DIMS = ['deviceCategory', 'country', 'region', 'city', 'landingPage', 'sessionSource', 'sessionMedium', 'sessionSourceMedium', 'sessionDefaultChannelGroup', 'sessionCampaignName', 'newVsReturning', 'browser', 'operatingSystem'];
async function ga4spec(b, at) {
  if (!/^properties\/\d+$/.test(String(b.id))) throw bad('GA4 property must look like properties/123456789');
  const events = Array.isArray(b.events) ? [...new Set(b.events.map(String))] : [];
  if (events.length > 10 || events.some((e) => !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(e))) throw bad('events must be up to 10 GA4 event names (letters, digits, underscores)');
  const channels = Array.isArray(b.channels) ? [...new Set(b.channels.map(String))] : [];
  if (channels.length > 6 || channels.some((c) => !CHANNELS.includes(c))) throw bad('Unknown session default channel group');
  const metrics = (Array.isArray(b.metrics) ? b.metrics : []).filter((m) => SPEC_METRICS.includes(m)).slice(0, 9);
  const dims = (Array.isArray(b.breakdowns) ? b.breakdowns : []).filter((d) => SPEC_DIMS.includes(d)).slice(0, 3);
  const ranges = Array.isArray(b.ranges) ? b.ranges.slice(0, 8) : [];
  if (!ranges.length || ranges.some((r) => !r || !DATE.test(r.start) || !DATE.test(r.end) || r.start > r.end || (Date.parse(r.end) - Date.parse(r.start)) / 864e5 > 550)) throw bad('ranges must be 1–8 {start, end} date ranges');
  const chF = !channels.length ? null : channels.length === 1
    ? { filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { matchType: 'EXACT', value: channels[0], caseSensitive: true } } }
    : { filter: { fieldName: 'sessionDefaultChannelGroup', inListFilter: { values: channels, caseSensitive: true } } };
  const evF = events.length ? { filter: { fieldName: 'eventName', inListFilter: { values: events, caseSensitive: true } } } : null;
  const both = evF ? (chF ? { andGroup: { expressions: [chF, evF] } } : evF) : null;
  const withF = (o, f) => (f ? Object.assign(o, { dimensionFilter: f }) : o);
  const M = [{ name: 'sessions' }].concat(metrics.map((name) => ({ name })));
  const dr = (list, off) => list.map((r, i) => ({ startDate: r.start, endDate: r.end, name: 'r' + (off + i) }));
  const chunks = []; for (let i = 0; i < ranges.length; i += 4) chunks.push({ off: i, list: ranges.slice(i, i + 4) });
  const cur = ranges[0], two = ranges.slice(0, 2);
  const reqs = [];
  chunks.forEach((c) => reqs.push({ tag: 'S', off: c.off, r: withF({ dateRanges: dr(c.list, c.off), metrics: M }, chF) }));
  if (evF) chunks.forEach((c) => reqs.push({ tag: 'E', off: c.off, r: withF({ dateRanges: dr(c.list, c.off), dimensions: [{ name: 'eventName' }], metrics: [{ name: 'eventCount' }], limit: 100 }, both) }));
  if (evF) reqs.push({ tag: 'A', r: { dateRanges: dr([cur], 0), dimensions: [{ name: 'eventName' }], metrics: [{ name: 'eventCount' }], dimensionFilter: evF, limit: 100 } });
  reqs.push({ tag: 'DS', r: withF({ dateRanges: dr([cur], 0), dimensions: [{ name: 'date' }], metrics: M, keepEmptyRows: true, limit: 1000 }, chF) });
  if (evF) reqs.push({ tag: 'DE', r: withF({ dateRanges: dr([cur], 0), dimensions: [{ name: 'date' }, { name: 'eventName' }], metrics: [{ name: 'eventCount' }], limit: 10000 }, both) });
  dims.forEach((d) => {
    reqs.push({ tag: 'BS:' + d, r: withF({ dateRanges: dr(two, 0), dimensions: [{ name: d }], metrics: M, orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 500 }, chF) });
    if (evF) reqs.push({ tag: 'BE:' + d, r: withF({ dateRanges: dr(two, 0), dimensions: [{ name: d }, { name: 'eventName' }], metrics: [{ name: 'eventCount' }], limit: 5000 }, both) });
  });
  const batches = []; for (let i = 0; i < reqs.length; i += 5) batches.push(reqs.slice(i, i + 5));
  const span = { startDate: ranges.reduce((a, r) => (r.start < a ? r.start : a), cur.start), endDate: ranges.reduce((a, r) => (r.end > a ? r.end : a), cur.end) };
  const [res, meta, any] = await Promise.all([
    Promise.all(batches.map((bt) => G.gapi(at, G.URLS.data + '/' + b.id + ':batchRunReports', { requests: bt.map((x) => x.r) }))),
    propMeta(at, b.id),
    G.gapi(at, G.URLS.data + '/' + b.id + ':runReport', { dateRanges: [span], dimensions: [{ name: 'date' }], metrics: [{ name: 'eventCount' }], limit: 1000 }).catch(() => null),
  ]);
  const rep = {}; batches.forEach((bt, i) => bt.forEach((x, k) => { (rep[x.tag] = rep[x.tag] || []).push({ off: x.off, r: (res[i].reports || [])[k] || {} }); }));
  const iso = (d) => d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8);
  const dv = (r, name, hdr) => { const i = (hdr || []).findIndex((h) => h.name === name); return i >= 0 ? r.dimensionValues[i].value : null; };
  const mv = (r, hdr) => { const o = {}; (hdr || []).forEach((h, i) => (o[h.name] = Number(r.metricValues[i].value) || 0)); return o; };
  const quality = { thresholded: false, otherRow: false, sampled: false };
  Object.values(rep).forEach((l) => l.forEach((x) => { const m = x.r.metadata; if (m) { if (m.subjectToThresholding) quality.thresholded = true; if (m.dataLossFromOtherRow) quality.otherRow = true; if (m.samplingMetadatas && m.samplingMetadatas.length) quality.sampled = true; } }));
  const rIdx = (r, hdr, single) => { const v = dv(r, 'dateRange', hdr); return v ? +v.replace(/^r/, '') : single; };
  const zeroEv = () => events.reduce((o, e) => ((o[e] = 0), o), {});
  const out = ranges.map((r) => ({ start: r.start, end: r.end, m: {}, events: zeroEv(), rows: 0 }));
  (rep.S || []).forEach((x) => { const h = x.r.dimensionHeaders, mh = x.r.metricHeaders; (x.r.rows || []).forEach((row) => { const i = rIdx(row, h, x.off); if (out[i]) { out[i].m = mv(row, mh); out[i].rows++; } }); });
  (rep.E || []).forEach((x) => { const h = x.r.dimensionHeaders; (x.r.rows || []).forEach((row) => { const i = rIdx(row, h, x.off), e = dv(row, 'eventName', h); if (out[i] && e in out[i].events) out[i].events[e] += Number(row.metricValues[0].value) || 0; }); });
  const evAll = zeroEv(); ((rep.A && rep.A[0].r.rows) || []).forEach((row) => { const e = dv(row, 'eventName', rep.A[0].r.dimensionHeaders); if (e in evAll) evAll[e] += Number(row.metricValues[0].value) || 0; });
  const live = any ? (any.rows || []).filter((r) => (Number(r.metricValues[0].value) || 0) > 0).map((r) => iso(r.dimensionValues[0].value)) : null;
  const daily = []; const dsR = rep.DS && rep.DS[0].r;
  ((dsR && dsR.rows) || []).forEach((row) => daily.push({ date: iso(dv(row, 'date', dsR.dimensionHeaders)), m: mv(row, dsR.metricHeaders), events: zeroEv() }));
  const seen = new Set(daily.map((d) => d.date)); (live || []).forEach((d) => { if (d >= cur.start && d <= cur.end && !seen.has(d)) { daily.push({ date: d, m: { sessions: 0 }, events: zeroEv() }); seen.add(d); } });
  daily.sort((x, y) => (x.date < y.date ? -1 : 1));
  const deR = rep.DE && rep.DE[0].r; ((deR && deR.rows) || []).forEach((row) => { const d = iso(dv(row, 'date', deR.dimensionHeaders)), e = dv(row, 'eventName', deR.dimensionHeaders); const x = daily.find((y) => y.date === d); if (x && e in x.events) x.events[e] += Number(row.metricValues[0].value) || 0; });
  const breakdowns = {}; const multi = two.length > 1;
  dims.forEach((d) => {
    const T = {}; const get = (k) => (T[k] = T[k] || { key: k, cur: { m: {}, events: zeroEv() }, prev: { m: {}, events: zeroEv() } });
    const bs = rep['BS:' + d][0].r; (bs.rows || []).forEach((row) => { const i = multi ? rIdx(row, bs.dimensionHeaders, 0) : 0; get(dv(row, d, bs.dimensionHeaders))[i ? 'prev' : 'cur'].m = mv(row, bs.metricHeaders); });
    const be = rep['BE:' + d] && rep['BE:' + d][0].r; ((be && be.rows) || []).forEach((row) => { const i = multi ? rIdx(row, be.dimensionHeaders, 0) : 0, e = dv(row, 'eventName', be.dimensionHeaders); const o = get(dv(row, d, be.dimensionHeaders))[i ? 'prev' : 'cur']; if (e in o.events) o.events[e] += Number(row.metricValues[0].value) || 0; });
    breakdowns[d] = { rows: Object.values(T), cut: (bs.rows || []).length >= 500 };
  });
  return {
    property: b.id, propertyName: meta.name, timeZone: meta.tz, timeZoneError: meta.error, propertyToday: meta.today,
    liveDays: live, channels, events, metrics, breakdowns, ranges: out, eventsAllChannels: evAll, daily, quality,
    source: 'GA4 Data API (batchRunReports)', filter: channels.length ? 'Session default channel group = ' + channels.join(' or ') : 'All traffic (no channel filter)', retrievedAt: new Date().toISOString(),
  };
}
module.exports.ga4evd = ga4evd; module.exports.ga4perf = ga4perf; module.exports.ga4spec = ga4spec; module.exports.ga4evlist = ga4evlist; // exported for tests
module.exports._test = { requestIssues, rangeIssues };
