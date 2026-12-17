// GET → {authed, configured, login}; lets the page decide whether to show the sign-in screen and which login is active.
// Master dashboard only (DASHBOARD_PASSWORD):
//   GET  ?clients=1           → every website the shared Google account can see, with its login status
//   POST ?setlogin=1 {domain, password} → create a client login for that website, or change its password
//                                (stored hashed in the private Blob store; signs that client out everywhere)
//   POST ?dellogin=1 {domain} → remove a client login created here
//   POST ?setsemrush=1 {domain, key} / ?delsemrush=1 {domain} → Semrush API key for one property (stored encrypted;
//                                Partner Group sites always use SEMRUSH_API_KEY). A client login may do this for its
//                                own website only (Settings menu).
//   GET  ?audit=1&from&to&dash&src → API tracker (_audit.js): own entries; the master sees every dashboard
//   GET  ?semkey=<domain>     → {own, last4, group, canEdit} for a website the login can see (the key itself is never sent)
const L = require('./_lib');
const G = require('./_google');
const body = (req) => { let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = null; } } return b || {}; };
module.exports = require('./_audit').wrap(async (req, res) => { // wrap: API tracker context
  const configured = !!(process.env.DASHBOARD_PASSWORD && process.env.SEMRUSH_API_KEY);
  if (configured) await L.prime();
  const login = configured ? L.tenantOf(req) : null;
  const q = req.query || {};
  const base = { configured, authed: !!login, missing: ['DASHBOARD_PASSWORD', 'SEMRUSH_API_KEY'].filter((k) => !process.env[k]) };
  if (!login) return L.send(res, 200, base);
  base.login = { kind: login.kind, name: login.name, all: !!login.all, domains: login.domains, names: login.names, semrush: !!login.semrush };
  const admin = login.kind === 'main';
  const deny = () => L.send(res, 403, { error: 'Only the master dashboard can do this.' });

  // API tracker: sign-ins and Semrush / GA4 / GSC calls with time, IP and location (own entries; master: every dashboard)
  if (q.audit) {
    try { return L.send(res, 200, await require('./_audit').read(login, q)); } catch (e) { return L.send(res, 500, { error: 'Could not read the API tracker: ' + (e.message || e) }); }
  }

  if (q.setlogin || q.dellogin) {
    if (!admin) return deny();
    if (req.method !== 'POST') return L.send(res, 405, { error: 'Use POST' });
    const b = body(req);
    try {
      if (q.setlogin) { const d = await L.setClientLogin(b.domain, b.password); return L.send(res, 200, { ok: true, domain: d, message: 'Login saved for ' + d + '. Share the password with the client; they sign in at this same address.' }); }
      const gone = await L.removeClientLogin(b.domain);
      return L.send(res, 200, { ok: true, removed: gone });
    } catch (e) { return L.send(res, e.status || 500, { error: e.message || 'Could not save the login.' }); }
  }

  // a client login may manage the Semrush key of its own website only; the master any non-group website
  const ownSite = (d) => login.kind === 'client' && !!L.rootOf(d) && login.domains[0] === L.rootOf(d);
  if (q.semkey) {
    const d = L.rootOf(q.semkey);
    if (!d || !(admin || ownSite(d) || L.domainAllowed(login, d))) return L.send(res, 403, { error: 'This login does not have access to that property.' });
    await L.loadSemKeys();
    const k = L.semrushKeys().find((x) => x.domain === d);
    return L.send(res, 200, { domain: d, group: L.inGroup(d), own: !!k, last4: k ? k.last4 : null, updated: k ? k.updated : null, canEdit: !L.inGroup(d) && (admin || ownSite(d)) });
  }
  if (q.setsemrush || q.delsemrush) {
    if (req.method !== 'POST') return L.send(res, 405, { error: 'Use POST' });
    const b = body(req);
    if (!admin && !ownSite(b.domain)) return L.send(res, 403, { error: login.kind === 'client' ? 'You can only set the Semrush key for your own website.' : 'Only the master dashboard or that website’s client login can do this.' });
    try {
      if (q.setsemrush) { const d = await L.setSemrushKey(b.domain, b.key); return L.send(res, 200, { ok: true, domain: d, message: 'Semrush key saved for ' + d + '. Semrush data now loads for this website in its client login.' }); }
      return L.send(res, 200, { ok: true, removed: await L.removeSemrushKey(b.domain) });
    } catch (e) { return L.send(res, e.status || 500, { error: e.message || 'Could not save the key.' }); }
  }

  if (q.clients) {
    if (!admin) return deny();
    await L.prime(true);
    await L.loadSemKeys(true);
    const semk = new Map(L.semrushKeys().map((k) => [k.domain, k]));
    const env = new Map(L.clients().map((c) => [c.domain, c.env]));
    const ui = new Map(L.uiClients().map((c) => [c.domain, c.updated]));
    await G.loadShared(true);
    const ag = G.agencyToken();
    const out = { agency: ag ? await G.sharedHealth() : { connected: false }, clients: [], note: null };
    const seen = {};
    if (G.configured()) {
      try {
        const { at } = await G.accessToken(req);
        const p = await G.listProps(at);
        p.gsc.forEach((s) => { const d = L.rootOf(s.site); if (d) (seen[d] = seen[d] || { gsc: false, ga4: false }).gsc = true; });
        p.ga4.forEach((g) => (g.domains || []).forEach((d) => { (seen[d] = seen[d] || { gsc: false, ga4: false }).ga4 = true; }));
      } catch (e) { out.note = 'Could not list Google websites: ' + e.message; if (e.expired && ag) out.agency = Object.assign({}, out.agency, { connected: false, expired: true }); }
    }
    const group = L.MAIN_DOMAINS.map((d) => d[0]);
    const inGroup = (d) => group.some((m) => d === m || d.endsWith('.' + m));
    let doms = Object.keys(seen).filter((d, i, a) => !a.some((x) => x !== d && d.endsWith('.' + x))); // collapse subdomains
    [...env.keys(), ...ui.keys(), ...group].forEach((d) => { if (!doms.includes(d)) doms.push(d); });
    out.clients = doms.sort().map((d) => ({
      domain: d, group: inGroup(d), gsc: !!(seen[d] && seen[d].gsc), ga4: !!(seen[d] && seen[d].ga4),
      login: ui.has(d) ? 'dashboard' : env.has(d) ? 'vercel' : inGroup(d) ? 'group' : null,
      updated: ui.get(d) || null, variable: env.get(d) || null,
      semrush: inGroup(d) ? 'group' : semk.has(d) ? 'own' : null, semrushLast4: semk.has(d) ? semk.get(d).last4 : null,
    }));
    out.groupName = L.GROUP.name; out.groupSet = !!process.env[L.GROUP.env];
    return L.send(res, 200, Object.assign(base, out));
  }
  return L.send(res, 200, base);
});
